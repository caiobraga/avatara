/** Visual de cada influenciador sobre o modelo 3D base (CC0). */
export interface LiveAvatarLook {
  outfit?: string;
  hair?: string;
  /** Gradiente do fundo da sala. */
  backdrop: [string, string];
}

export const HOST_MODEL_URL = "/avatars/host.glb";

export const DEFAULT_LOOK: LiveAvatarLook = {
  outfit: "#5a6cf2",
  hair: "#2b1a12",
  backdrop: ["#dbe4ff", "#f3d9fa"],
};
