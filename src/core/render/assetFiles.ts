/**
 * Reads built model files from disk (Node only): for unit tests and scripts, which have no
 * server to fetch from. The game itself loads models through `AssetStore`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeAsset, type MeshAsset } from './assets';

/** Path of the built file of a model name such as `zoning/r1_0_0` or `core/occlusion_reference`. */
export function modelPath(name: string): string {
  const [slice, file] = name.split('/') as [string, string];
  const rel = slice === 'core' ? `./models/${file}.glb` : `../../features/${slice}/render/models/${file}.glb`;
  return fileURLToPath(new URL(rel, import.meta.url));
}

/** The bytes of a model file as the browser would receive them. */
export function loadModel(name: string): ArrayBuffer {
  const buf = readFileSync(modelPath(name));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

/** A decoded model from disk. */
export function loadAsset(name: string): MeshAsset {
  return decodeAsset(loadModel(name));
}
