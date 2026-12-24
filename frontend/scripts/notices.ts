/**
 * Builds THIRD_PARTY_NOTICES.txt: the licence of every package bundled into
 * the interface. It ships in the wheel beside the code it covers.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Dependency } from 'rollup-plugin-license';

interface Notice {
  name: string;
  version: string;
  licence: string;
  text: string;
}

/** Bundled as styles and fonts, which the JavaScript graph does not show. */
const STYLES = ['@carbon/react', '@carbon/styles', '@ibm/plex'];

const HEADER = `Third-party notices

The Tessellum interface includes the packages below, each under its own licence.
This file is generated when the interface is built.`;

function fromFolder(name: string): Notice {
  const folder = path.join('node_modules', name);
  const manifest = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8')) as {
    version: string;
    license: string;
  };
  const file = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
  return {
    name,
    version: manifest.version,
    licence: manifest.license,
    text: file ? readFileSync(path.join(folder, file), 'utf8') : '',
  };
}

/** The notices as text; throws when a package names no licence at all. */
export function notices(dependencies: Dependency[]): string {
  const found = new Map<string, Notice>();
  for (const d of dependencies) {
    const { name, version, license: licence } = d;
    if (!name || !version || !licence) throw new Error(`${name ?? 'a package'} names no licence`);
    const text = [d.licenseText, d.noticeText].filter(Boolean).join('\n\n');
    found.set(`${name}@${version}`, { name, version, licence, text });
  }
  for (const name of STYLES) {
    const notice = fromFolder(name);
    found.set(`${name}@${notice.version}`, notice);
  }
  const sections = [...found.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      ({ name, version, licence, text }) =>
        `${name} ${version}\nLicence: ${licence}\n\n` +
        (text.trim() || 'The package ships no licence text; its licence is the one named above.'),
    );
  return [HEADER, ...sections].join(`\n\n${'-'.repeat(79)}\n\n`) + '\n';
}
