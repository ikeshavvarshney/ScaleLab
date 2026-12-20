export function readTheme() {
  try {
    return localStorage.getItem('scalelab-theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}
