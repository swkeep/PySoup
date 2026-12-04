//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Human-readable board labels. WebREPL ports come back from the backend as
// "Wi-Fi 192.168.x.x:8266", so display code must not prepend the transport a
// second time.

export function boardTransportLabel(transport) {
  return transport === "webrepl" ? "Wi-Fi" : "serial";
}

export function boardAddress(port, transport) {
  const value = String(port || "").trim();
  if (!value) return "";
  if (transport === "webrepl" && !/^wi-?fi\b/i.test(value)) return `Wi-Fi ${value}`;
  return value;
}

export function boardStatusLabel(port, transport) {
  const address = boardAddress(port, transport);
  if (!address) return "not connected";
  if (transport === "webrepl" && /^wi-?fi\b/i.test(address)) return `ESP32 · ${address}`;
  return `ESP32 · ${boardTransportLabel(transport)} · ${address}`;
}
