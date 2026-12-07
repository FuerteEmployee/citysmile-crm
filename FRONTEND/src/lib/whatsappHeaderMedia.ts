// What a WhatsApp template's media header needs, and Meta's limits for it.
// Shared by the template, campaign, bulk-send and inbox screens.

export type HeaderMedia = "image" | "video";

export const HEADER_MEDIA_RULES: Record<
  HeaderMedia,
  { accept: string; mime: RegExp; maxBytes: number; label: string; hint: string }
> = {
  image: {
    accept: "image/jpeg,image/png",
    mime: /^image\/(jpeg|png)$/,
    maxBytes: 5 * 1024 * 1024,
    label: "Header image",
    hint: "JPG or PNG, max 5 MB",
  },
  video: {
    accept: "video/mp4",
    mime: /^video\/mp4$/,
    maxBytes: 16 * 1024 * 1024,
    label: "Header video",
    hint: "MP4 (H.264 video, AAC audio), max 16 MB",
  },
};

// "image", "video" or null for a template from the templates API.
export const headerMediaOf = (template?: { requiresImage?: boolean; requiresVideo?: boolean } | null): HeaderMedia | null => {
  if (template?.requiresVideo) return "video";
  if (template?.requiresImage) return "image";
  return null;
};

// Error text when `file` breaks Meta's rules for `media`, else "".
export const headerFileError = (media: HeaderMedia, file: File): string => {
  const rule = HEADER_MEDIA_RULES[media];
  if (!rule.mime.test(file.type)) return media === "video" ? "Use an MP4 video" : "Use a JPG or PNG image";
  if (file.size > rule.maxBytes) return media === "video" ? "Video is larger than 16 MB" : "Image is larger than 5 MB";
  return "";
};
