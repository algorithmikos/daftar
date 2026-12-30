import { defineConfig } from 'wxt';

export default defineConfig({
  outDir: process.env.DAFTAR_OUT ?? 'dist',
  modules: ['@wxt-dev/module-svelte'],
  manifest: {
    name: 'Daftar',
    // Public half of the signing key. It fixes the extension ID, so data no longer depends on the folder. Never change it.
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxpZR7sw13v/G2TTFnHuqj80DOhtc4q7/1wSUHfWDOmXDYt5B8+nIjGm47tku9oILLTSAFd3G1YCPVZx9T5H2MopQx9tnxaZV4Y7BpH4mFDvAlD2gGDdTP1qoQzuWjQLDYsRpfictRJe7qWFcLYDH0ROdlTtJzq7fS1hVKdirsDKGMaa4AUXyG2Y4itLXDPTXcQGiOn0jqziN1nV/1M2f4sm8i9/KZ6kx9pTzBmt7eeNLnHaDqwcy1HfUymnq7Xoa5Jak5v+MfBTv+1BlMd7I5qDFljD0dRvOlEaQdVxAbsVM4PsDKiMlEj7oSPQgNg+3CgLWmYNSRK9oTxHkn5EWywIDAQAB',
    description: 'Sessions, bookmarks and Later',
    // Argon2id runs as WebAssembly that ships inside the extension.
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
    permissions: ['tabs', 'storage', 'unlimitedStorage', 'favicon', 'contextMenus', 'alarms', 'idle', 'identity'],
    // Asked for only when you turn on automatic backup or import the browser's bookmarks.
    optional_permissions: ['downloads', 'bookmarks'],
    // Asked for only when you connect, and only for your own server's address.
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    incognito: 'not_allowed',
    action: { default_title: 'Save to Daftar' },
    commands: {
      _execute_action: { suggested_key: { default: 'Alt+Shift+S' } },
      'save-later': { suggested_key: { default: 'Alt+Shift+L' }, description: 'Save for later and close tab' },
      'open-manager': { suggested_key: { default: 'Alt+Shift+D' }, description: 'Open Daftar' },
    },
  },
});
