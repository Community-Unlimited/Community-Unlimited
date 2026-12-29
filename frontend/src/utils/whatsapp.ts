export function formatWhatsAppProvider(
  provider?: string | null,
  providerLabel?: string | null,
): string {
  if (providerLabel) return providerLabel;
  switch ((provider || "").toLowerCase()) {
    case "oracle":
    case "bridge":
      return "WhatsApp Business Bridge (Google Cloud)";
    case "cloud":
      return "Meta WhatsApp Cloud API";
    case "twilio":
      return "Twilio WhatsApp";
    case "waha":
      return "Self-Hosted WAHA Bridge";
    case "openwa":
      return "Self-Hosted OpenWA Bridge";
    case "fake":
      return "Local Simulator";
    default:
      return provider || "Checking…";
  }
}
