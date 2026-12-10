try {
  const scheme = localStorage.getItem('fca32.colorScheme');
  if (scheme === 'light' || scheme === 'dark') {
    document.querySelector('meta[name="color-scheme"]').content = scheme;
  }
} catch {
  // Keep the system color scheme when browser storage is unavailable.
}
