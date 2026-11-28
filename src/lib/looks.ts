/** Fundo da sala ao vivo e dos cartões de cada influenciador. */
export interface LiveAvatarLook {
  backdrop: [string, string];
}

export const DEFAULT_LOOK: LiveAvatarLook = {
  backdrop: ["#dbe4ff", "#f3d9fa"],
};

/** Retrato neutro, usado só enquanto o rosto realista não foi carregado. */
export const PLACEHOLDER_PORTRAIT = "/avatars/placeholder.svg";
