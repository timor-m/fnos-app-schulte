// 仅为带飞牛客户端标识的安卓宿主收紧顶栏，普通 WebView 沿用浏览器布局。
export function hasAndroidFnosTitlebar(userAgent: string): boolean {
  return /\bAndroid\b/i.test(userAgent) && /\bFNApp(?:Type\/\w+|Ver\/[\d.]+)/i.test(userAgent);
}
