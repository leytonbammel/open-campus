import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type ConfigEnv, type UserManifest } from 'wxt';

export function buildManifest({ mode }: Pick<ConfigEnv, 'mode'>): UserManifest {
  const hostPermissions = ['https://*.instructure.com/*'];
  if (mode === 'development') {
    hostPermissions.push('<all_urls>');
  }

  return {
    name: 'open-canvas',
    description:
      'Themes and dashboard upgrades for Canvas LMS. Free and open source.',
    permissions: ['storage', 'sidePanel', 'scripting', 'activeTab'],
    host_permissions: hostPermissions,
    optional_host_permissions: ['https://*/*'],
  };
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: buildManifest,
});
