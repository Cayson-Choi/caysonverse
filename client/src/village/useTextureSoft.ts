import { useEffect } from "react";
import { useLoader, useThree } from "@react-three/fiber";
import { TextureLoader, type Texture } from "three";
import { decodeTextures, isUploaded } from "./entryRevealModel";

/**
 * drei's useTexture without its upload on mount: that one puts the picture on the GPU the moment it mounts, decoding it on the main
 * thread (a 2048 px light map: 340 ms on a slow phone, six of the lake's in a row: 700 ms). Here it is decoded off the thread first, then
 * uploaded. The same loader cache (useTexture.preload starts the same download).
 */
export function useTextureSoft(url: string): Texture;
export function useTextureSoft(urls: string[]): Texture[];
export function useTextureSoft(input: string | string[]): Texture | Texture[] {
  const tex = useLoader(TextureLoader, input as string[]) as Texture | Texture[];
  const gl = useThree((s) => s.gl);
  const key = (Array.isArray(tex) ? tex : [tex]).map((t) => t.uuid).join(",");
  useEffect(() => {
    let dead = false;
    const list = Array.isArray(tex) ? tex : [tex];
    void decodeTextures(list, 5000).then(() => {
      if (!dead) for (const t of list) if (!isUploaded(gl, t)) gl.initTexture(t);
    });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the textures' identity, not the array's
  }, [gl, key]);
  return tex;
}
