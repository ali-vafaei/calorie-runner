import {
  AbstractMesh,
  Scene,
  SceneLoader,
  TransformNode
} from "@babylonjs/core";

export type AssetLog = (message: string, data?: unknown) => void;

export interface TemplateAssetRequest {
  key: string;
  rootUrl: string;
  fileName: string;
  templateName: string;
  timeoutMs: number;
  skipMaterials?: boolean;
}

export class AssetLoader {
  private readonly templateCache = new Map<string, Promise<TransformNode>>();

  constructor(
    private readonly scene: Scene,
    private readonly log: AssetLog
  ) {}

  loadTemplate(request: TemplateAssetRequest): Promise<TransformNode> {
    const cached = this.templateCache.get(request.key);
    if (cached) return cached;

    const promise = this.importTemplate(request).catch((error) => {
      this.templateCache.delete(request.key);
      throw error;
    });
    this.templateCache.set(request.key, promise);
    return promise;
  }

  private importTemplate(request: TemplateAssetRequest): Promise<TransformNode> {
    let timedOut = false;
    let timer: ReturnType<typeof window.setTimeout> | undefined;
    const pluginObserver = request.skipMaterials
      ? SceneLoader.OnPluginActivatedObservable.add((loader) => {
        const gltfLoader = loader as { name?: string; skipMaterials?: boolean; loadAllMaterials?: boolean };
        if (gltfLoader.name !== "gltf") return;
        gltfLoader.skipMaterials = true;
        gltfLoader.loadAllMaterials = false;
      })
      : null;

    const removePluginObserver = () => {
      if (pluginObserver) SceneLoader.OnPluginActivatedObservable.remove(pluginObserver);
    };

    const imported = SceneLoader.ImportMeshAsync("", request.rootUrl, request.fileName, this.scene)
      .then((result) => {
        removePluginObserver();
        if (timer !== undefined) window.clearTimeout(timer);
        if (timedOut) {
          disposeMeshes(result.meshes);
          throw new Error(`Asset loaded after timeout: ${request.fileName}`);
        }
        if (!result.meshes.length) {
          throw new Error(`Asset loaded with no meshes: ${request.fileName}`);
        }

        const template = new TransformNode(request.templateName, this.scene);
        for (const mesh of result.meshes) {
          mesh.parent = template;
          mesh.setEnabled(false);
          mesh.isPickable = false;
          mesh.checkCollisions = false;
        }
        template.setEnabled(false);
        this.log("asset template loaded", {
          key: request.key,
          file: request.fileName,
          meshes: result.meshes.length
        });
        return template;
      })
      .catch((error) => {
        removePluginObserver();
        if (timer !== undefined) window.clearTimeout(timer);
        this.log("asset template failed", {
          key: request.key,
          file: request.fileName,
          error: error instanceof Error ? error.message : String(error)
        });
        throw error;
      });

    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => {
        timedOut = true;
        removePluginObserver();
        const error = new Error(`Timed out loading ${request.fileName} after ${request.timeoutMs}ms`);
        this.log("asset template timeout", { key: request.key, file: request.fileName, timeoutMs: request.timeoutMs });
        reject(error);
      }, request.timeoutMs);
    });

    return Promise.race([imported, timeout]);
  }
}

function disposeMeshes(meshes: AbstractMesh[]): void {
  for (const mesh of meshes) {
    mesh.dispose(false, true);
  }
}
