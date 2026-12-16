/* Ambient stand-in for three, used only by the supplied Lanyard component.
   three@0.187 ships no type declarations of its own and @types/three is not
   installed - the intro demo is the only importer in this repo, so the
   declaration lives here instead of in the app's package.json.

   Every export is deliberately loose: classes accept any constructor
   arguments and read back as any through the index signature, and all
   instance types are structurally identical, so the vendor component's
   internal plumbing never trips on nominal mismatches. The intro's tsc gate
   audits our own code; it does not need to audit the vendor component. */
declare module 'three' {
  export class Box3 { constructor(...args: any[]); [key: string]: any; }
  export class BufferAttribute { constructor(...args: any[]); [key: string]: any; }
  export class BufferGeometry { constructor(...args: any[]); [key: string]: any; }
  export class CanvasTexture { constructor(...args: any[]); [key: string]: any; }
  export class CatmullRomCurve3 { constructor(...args: any[]); [key: string]: any; }
  export class Color { constructor(...args: any[]); [key: string]: any; }
  export class DataTexture { constructor(...args: any[]); [key: string]: any; }
  export class DirectionalLight { constructor(...args: any[]); [key: string]: any; }
  export class ExtrudeGeometry { constructor(...args: any[]); [key: string]: any; }
  export class Group { constructor(...args: any[]); [key: string]: any; }
  export class Material { constructor(...args: any[]); [key: string]: any; }
  export class Matrix4 { constructor(...args: any[]); [key: string]: any; }
  export class Mesh { constructor(...args: any[]); [key: string]: any; }
  export class MeshBasicMaterial { constructor(...args: any[]); [key: string]: any; }
  export class MeshPhysicalMaterial { constructor(...args: any[]); [key: string]: any; }
  export class MeshStandardMaterial { constructor(...args: any[]); [key: string]: any; }
  export class Path {
    constructor(...args: any[]);
    /* The vendor code passes Shape/Path where its own PathLike interface is
       expected; named members, not just the index signature, satisfy it. */
    moveTo(...args: any[]): any;
    lineTo(...args: any[]): any;
    bezierCurveTo(...args: any[]): any;
    [key: string]: any;
  }
  export class PerspectiveCamera { constructor(...args: any[]); [key: string]: any; }  export class PlaneGeometry { constructor(...args: any[]); [key: string]: any; }
  export class PMREMGenerator { constructor(...args: any[]); [key: string]: any; }
  export class Quaternion { constructor(...args: any[]); [key: string]: any; }
  export class Raycaster { constructor(...args: any[]); [key: string]: any; }
  export class Scene { constructor(...args: any[]); [key: string]: any; }
  export class Shape {
    constructor(...args: any[]);
    moveTo(...args: any[]): any;
    lineTo(...args: any[]): any;
    bezierCurveTo(...args: any[]): any;
    [key: string]: any;
  }
  export class ShapeGeometry { constructor(...args: any[]); [key: string]: any; }
  export class TorusGeometry { constructor(...args: any[]); [key: string]: any; }
  export class Vector2 { constructor(...args: any[]); [key: string]: any; }
  export class Vector3 { constructor(...args: any[]); [key: string]: any; }
  export class WebGLRenderer { constructor(...args: any[]); [key: string]: any; }
  export interface WebGLProgramParametersWithUniforms { [key: string]: any; }
  export const ClampToEdgeWrapping: any;
  export const DoubleSide: any;
  export const LinearFilter: any;
  export const LinearMipmapLinearFilter: any;
  export const NeutralToneMapping: any;
  export const RepeatWrapping: any;
  export const SRGBColorSpace: any;
}
