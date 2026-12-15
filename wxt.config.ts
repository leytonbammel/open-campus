import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type ConfigEnv, type UserManifest } from 'wxt';

// Fixed 2048-bit RSA public key (SubjectPublicKeyInfo DER, Base64) used only
// in development builds so the unpacked extension keeps a stable ID
// (oohcmdmlcoggkohklgnkcheofnnllnfe) for the Google OAuth redirect URI.
const DEV_MANIFEST_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAkN2NhsW/eipxJ+HnNwPBGibTfIkqFxbCtchD/c1LDBDFs6DHRa7Zwd32ViGYNCmgyOn2JSzcAt5AVwh23/+upH/Y4PkxACKdG8sK1BXq4TH0aafGLfxGaKA0P3dKV5rpwixHlbnqd3pTbFDzIYXPW1stiw3I/yI4ZjWQshT+maLfSq3dGgCwQ0XQJWkEy4AiumDQpxMkcZpWi9X9vnk9P5ZPFfvCcRe39IPp5+EJ6v0LoyUtVAo1345vR95qN3zA+vch2iFoJonY4ALcyRCMs8np4gA5LlTuqqXMeuxX4JascF28ANrtIkFkdHjZfBpOdPpkJ56JwkXziTQhdvXRdwIDAQAB';

export function buildManifest({ mode }: Pick<ConfigEnv, 'mode'>): UserManifest {
  const hostPermissions = ['https://*.instructure.com/*'];
  // OC_STRICT_HOSTS=1 keeps production host permissions in a dev build, so the
  // Google spike's CORS results are not masked by <all_urls>.
  if (mode === 'development' && process.env.OC_STRICT_HOSTS !== '1') {
    hostPermissions.push('<all_urls>');
  }

  return {
    name: 'OpenCampus',
    description:
      'Themes and dashboard upgrades for Canvas LMS. Free and open source.',
    permissions: ['storage', 'sidePanel', 'scripting', 'activeTab', 'identity', 'offscreen', 'alarms'],
    host_permissions: hostPermissions,
    optional_host_permissions: ['https://*/*'],
    ...(mode === 'development' ? { key: DEV_MANIFEST_KEY } : {}),
  };
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: buildManifest,
  hooks: {
    'entrypoints:found': (wxt, infos) => {
      if (wxt.config.mode !== 'development') {
        for (let i = infos.length - 1; i >= 0; i--) {
          if (infos[i]?.name === 'google-spike' || infos[i]?.name === 'mcp-spike') {
            infos.splice(i, 1);
          }
        }
      }
    },
  },
});
