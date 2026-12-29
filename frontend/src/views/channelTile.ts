/**
 * One tile of an image, its channels combined on the graphics card.
 *
 * Each channel is an integer texture of the stored values. For each, with
 * value `v`:
 *
 *     t     = clamp((v - min) / (max - min), 0, 1) ^ gamma
 *     pixel = clamp(sum over channels of t * colour, 0, 1)
 *
 * With a stain, the channels are the colours of a brightfield image instead,
 * and `t` above, before its gamma, is the light `I` of 255. Then:
 *
 *     amount = sum over colours of weight * -log10(max(I, 1) / background)
 *     t      = clamp((abs(amount) or amount - min) / (max - min), 0, 1) ^ gamma
 *     pixel  = 1 - t * (1 - colour)
 *
 * Integer textures cannot be smoothed, so the nearest pixel is taken. The
 * placement by four corners is that of deck.gl's `BitmapLayer`.
 */
import type { DefaultProps, LayerContext, UpdateParameters } from '@deck.gl/core';
import { BitmapLayer, type BitmapLayerProps } from '@deck.gl/layers';
import type { Texture } from '@luma.gl/core';

import { MAX_CHANNELS, type ChannelStyle } from '../lib/channels';
import type { StainStyle } from '../lib/stains';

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
  /** Show a separated stain; the channels are then red, green and blue. */
  stain?: StainStyle | null;
}

const each = <T>(make: (k: number) => T) => Array.from({ length: MAX_CHANNELS }, (_, k) => make(k));

const uniforms = `\
layout(std140) uniform channelsUniforms {
  vec4 colours[${MAX_CHANNELS}]; // red, green, blue, gamma
  vec4 ranges[${MAX_CHANNELS}];  // lowest, highest
  vec4 stainColour; // red, green, blue, gamma
  vec4 stainRange;  // lowest, highest
  vec4 background;  // red, green, blue
  vec4 weights;     // of red, green, blue; 1 to take the size of the amount
  int count;
  int separated;
} channels;
`;

const channelsModule = {
  name: 'channels',
  fs: uniforms,
  uniformTypes: {
    colours: ['vec4<f32>', MAX_CHANNELS],
    ranges: ['vec4<f32>', MAX_CHANNELS],
    stainColour: 'vec4<f32>',
    stainRange: 'vec4<f32>',
    background: 'vec4<f32>',
    weights: 'vec4<f32>',
    count: 'i32',
    separated: 'i32',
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

// Where a value is in a range. Without a width, the range is a step.
float within(float value, vec2 range) {
  if (range.y <= range.x) return float(value > range.y);
  return clamp((value - range.x) / (range.y - range.x), 0.0, 1.0);
}

float light(usampler2D pixels, int k) {
  if (k >= channels.count) return 0.0;
  ivec2 size = textureSize(pixels, 0);
  ivec2 at = clamp(ivec2(floor(vTexCoord * vec2(size))), ivec2(0), size - 1);
  float value = float(texelFetch(pixels, at, 0).r);
  return within(value, channels.ranges[k].xy);
}

vec3 stain() {
  vec3 seen = vec3(light(channel0, 0), light(channel1, 1), light(channel2, 2));
  vec3 density = -log(max(seen, 1.0 / 255.0) / channels.background.rgb) / log(10.0);
  float amount = dot(density, channels.weights.rgb);
  if (channels.weights.a > 0.0) amount = abs(amount);
  float t = pow(within(amount, channels.stainRange.xy), channels.stainColour.a);
  return 1.0 - t * (1.0 - channels.stainColour.rgb);
}

void main(void) {
  vec3 sum = vec3(0.0);
  if (channels.separated > 0) sum = stain();
  else {
${each((k) => `    sum += pow(light(channel${k}, ${k}), channels.colours[${k}].a) * channels.colours[${k}].rgb;`).join('\n')}
  }
  fragColor = vec4(clamp(sum, 0.0, 1.0), layer.opacity);
  geometry.uv = vTexCoord;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

const defaultProps: DefaultProps<ChannelTileProps> = {
  pixels: { type: 'array', value: [], compare: true },
  styles: { type: 'array', value: [], compare: false },
  stain: { type: 'object', value: null, optional: true, compare: false },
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
    const { pixels, styles, stain } = this.props;
    const drawn = pixels.slice(0, Math.min(styles.length, MAX_CHANNELS));
    const found = drawn.map((channel) => textures.get(channel) ?? blank);
    model.shaderInputs.setProps({
      bitmap: { bounds, coordinateConversion },
      channels: {
        colours: each((k) => [...(styles[k]?.colour ?? [0, 0, 0]), styles[k]?.gamma ?? 1]),
        ranges: each((k) => [...(styles[k]?.range ?? [0, 1]), 0, 0]),
        stainColour: [...(stain?.colour ?? [0, 0, 0]), stain?.gamma ?? 1],
        stainRange: [...(stain?.range ?? [0, 1]), 0, 0],
        background: [...(stain?.background ?? [1, 1, 1]), 0],
        weights: [...(stain?.weights ?? [0, 0, 0]), Number(stain?.absolute ?? false)],
        count: found.length,
        separated: Number(Boolean(stain) && found.length === 3),
        ...Object.fromEntries(each((k) => [`channel${k}`, found[k] ?? blank])),
      },
    });
    model.draw(this.context.renderPass);
  }
}
