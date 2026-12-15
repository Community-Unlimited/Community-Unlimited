/**
 * Shared KOPINITY campaign attribution channel taxonomy (Section 02 Q6 & 06).
 */

export const ATTRIBUTION_SOURCE_OPTIONS = [
  { value: "friend_family", label: "Friend, neighbour or family" },
  { value: "whatsapp", label: "WhatsApp message or group" },
  { value: "facebook_instagram", label: "Facebook or Instagram" },
  { value: "poster_flyer", label: "Poster, banner or flyer" },
  { value: "aac_rn_cc", label: "AAC, RN or community club" },
  { value: "onepa", label: "onePA website or app" },
  { value: "kopinity_event", label: "KOPINITY event or coffee demonstration" },
  { value: "kopinity_website", label: "KOPINITY website" },
  { value: "something_else", label: "Something else" },
  { value: "unknown", label: "Can't quite remember!" },
] as const;
