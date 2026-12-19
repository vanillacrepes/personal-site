export function detectBrowser(): string {
  if (typeof navigator === "undefined") return "browser";
  const ua = navigator.userAgent;
  if (/Edg(e|A|iOS)?\//.test(ua)) return "edge";
  if (/OPR\/|Opera/.test(ua)) return "opera";
  if (/SamsungBrowser/.test(ua)) return "samsung";
  if (/Firefox\/|FxiOS/.test(ua)) return "firefox";
  if (/Chrome\/|CriOS/.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "browser";
}

export function makePrompt(name: string): string {
  return `${name.toLowerCase().replace(/\s+/g, "_")}@${detectBrowser()}:`;
}