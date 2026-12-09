//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

const ACTIVE_DEVICE_KEY = "workbench.activeDeviceId";

export function setActiveDeviceId(deviceId) {
  try {
    if (deviceId) localStorage.setItem(ACTIVE_DEVICE_KEY, deviceId);
    else localStorage.removeItem(ACTIVE_DEVICE_KEY);
  } catch {
    // Device selection remains available for this session.
  }
}

export function deviceHeaders(deviceId) {
  return deviceId ? { "X-Device-Id": deviceId } : {};
}

export async function api(path, options = {}) {
  let deviceId = "";
  try {
    deviceId = localStorage.getItem(ACTIVE_DEVICE_KEY) || "";
  } catch {
    // Private mode: requests use the backend's active connection.
  }
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(deviceId ? { "X-Device-Id": deviceId } : {}),
      ...(options.headers || {}),
    },
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Backend returned HTTP ${response.status}. Is the backend running?`);
  }
  if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export const post = (path, body = {}, options = {}) => api(path, {
  ...options,
  method: "POST",
  body: JSON.stringify(body),
});

export const saveFile = (path, content, deviceId = "") =>
  api("/api/file?path=" + encodeURIComponent(path), {
    method: "PUT",
    body: JSON.stringify({ content }),
    ...(deviceId ? { headers: { "X-Device-Id": deviceId } } : {}),
  });
