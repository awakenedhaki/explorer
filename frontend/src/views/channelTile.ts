/**
 * One tile of an image, its channels combined on the graphics card.
 *
 * Each channel is an integer texture of the stored values. For each, with
 * value `v`:
 *
 *     t     = clamp((v - min) / (max - min), 0, 1) ^ gamma
 *     pixel = clamp(sum over channels of t * colour, 0, 1)
 *
 * Integer textures cannot be smoothed, so the nearest pixel is taken. The
 * placement by four corners is that of deck.gl's `BitmapLayer`.
 */
import type { DefaultProps, LayerContext, UpdateParameters } from '@deck.gl/core';
import { BitmapLayer, type BitmapLayerProps } from '@deck.gl/layers';
import type { Texture } from '@luma.gl/core';

import { MAX_CHANNELS, type ChannelStyle } from '../lib/channels';

/** One channel of a tile, as stored. */
export interface ChannelPixels {
  data: Uint8Array | Uint16Array;
  width: number;
  height: number;
}

interface ChannelTileProps {
  /** The visible channels, at most `MAX_CHANNELS`. */
  pixels: ChannelPixels[];
  /** One for each of `pixels`. */
  styles: ChannelStyle[];
}

const each = <T>(make: (k: number) => T) => Array.from({ length: MAX_CHANNELS }, (_, k) => make(k));

const uniforms = `\
layout(std140) uniform channelsUniforms {
  vec4 colours[${MAX_CHANNELS}]; // red, green, blue, gamma
  vec4 ranges[${MAX_CHANNELS}];  // lowest, highest
  int count;
} channels;
`;

const channelsModule = {
  name: 'channels',
  fs: uniforms,
  uniformTypes: {
    colours: ['vec4<f32>', MAX_CHANNELS],
    ranges: ['vec4<f32>', MAX_CHANNELS],
    count: 'i32',
  },
} as const;

const fs = `\
#version 300 es
#define SHADER_NAME channel-tile-fragment-shader
precision highp float;
precision highp int;
precision highp usampler2D;

${each((k) => `uniform usampler2D channel${k};`).join('\n')}

in vec2 vTexCoord;
in vec2 vTexPos;
out vec4 fragColor;

vec3 light(usampler2D pixels, int k) {
  if (k >= channels.count) return vec3(0.0);
  ivec2 size = textureSize(pixels, 0);
  ivec2 at = clamp(ivec2(floor(vTexCoord * vec2(size))), ivec2(0), size - 1);
  float value = float(texelFetch(pixels, at, 0).r);
  float low = channels.ranges[k].x;
  float high = channels.ranges[k].y;
  // Without a width, the range is a step.
  float t = high > low ? clamp((value - low) / (high - low), 0.0, 1.0) : float(value > high);
  return pow(t, channels.colours[k].a) * channels.colours[k].rgb;
}

void main(void) {
  vec3 sum = vec3(0.0);
${each((k) => `  sum += light(channel${k}, ${k});`).join('\n')}
  fragColor = vec4(clamp(sum, 0.0, 1.0), layer.opacity);
  geometry.uv = vTexCoord;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

const defaultProps: DefaultProps<ChannelTileProps> = {
  pixels: { type: 'array', value: [], compare: true },
  styles: { type: 'array', value: [], compare: false },
};

// Not an interface: deck.gl asks for a type with an index signature.
type Textures = {
  /** On the graphics card, by the pixels they were made from. */
  textures?: Map<ChannelPixels, Texture>;
  /** For the samplers that no channel uses. */
  blank?: Texture;
};

export class ChannelTileLayer extends BitmapLayer<Required<ChannelTileProps>> {
  static override layerName = 'ChannelTileLayer';
  static override defaultProps = defaultProps as DefaultProps<BitmapLayerProps>;
  declare state: BitmapLayer['state'] & Textures;

  override getShaders() {
    const shaders = super.getShaders();
    return { ...shaders, fs, source: undefined, modules: [...shaders.modules, channelsModule] };
  }

  override updateState(params: UpdateParameters<this>) {
    super.updateState(params);
    if (params.props.pixels === params.oldProps.pixels && this.state.textures) return;
    const before = this.state.textures ?? new Map<ChannelPixels, Texture>();
    const textures = new Map(
      this.props.pixels
        .slice(0, MAX_CHANNELS)
        .map((pixels) => [pixels, before.get(pixels) ?? this.#upload(pixels)]),
    );
    for (const [pixels, texture] of before) if (!textures.has(pixels)) texture.destroy();
    const blank =
      this.state.blank ?? this.#upload({ data: new Uint8Array(1), width: 1, height: 1 });
    this.setState({ textures, blank });
  }

  #upload({ data, width, height }: ChannelPixels): Texture {
    return this.context.device.createTexture({
      format: data instanceof Uint16Array ? 'r16uint' : 'r8uint',
      width,
      height,
      data,
      sampler: { minFilter: 'nearest', magFilter: 'nearest' },
    });
  }

  override finalizeState(context: LayerContext) {
    super.finalizeState(context);
    this.state.textures?.forEach((texture) => texture.destroy());
    this.state.blank?.destroy();
  }

  override draw() {
    const { model, textures, blank, bounds, coordinateConversion } = this.state;
    if (!model || !textures || !blank) return;
    const { pixels, styles } = this.props;
    const drawn = pixels.slice(0, Math.min(styles.length, MAX_CHANNELS));
    const found = drawn.map((channel) => textures.get(channel) ?? blank);
    model.shaderInputs.setProps({
      bitmap: { bounds, coordinateConversion },
      channels: {
        colours: each((k) => [...(styles[k]?.colour ?? [0, 0, 0]), styles[k]?.gamma ?? 1]),
        ranges: each((k) => [...(styles[k]?.range ?? [0, 1]), 0, 0]),
        count: found.length,
        ...Object.fromEntries(each((k) => [`channel${k}`, found[k] ?? blank])),
      },
    });
    model.draw(this.context.renderPass);
  }
}
