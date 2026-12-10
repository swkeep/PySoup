export const DEVICE_ACCENTS = ["#6f9cf5", "#4cd964", "#e7b33a", "#b48ef5", "#4cc9c0", "#f08a5d"];

export function deviceAccent(deviceId, devices = []) {
  const index = devices.findIndex((device) => device.id === deviceId);
  return DEVICE_ACCENTS[(index < 0 ? 0 : index) % DEVICE_ACCENTS.length];
}

export function accentAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}
