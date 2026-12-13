// https://nuxt.com/docs/api/configuration/nuxt-config
import { readFileSync } from 'fs';
import { APP_BRANDING_DEFAULTS } from './shared/config/app-branding';
import { isEnvTruthy } from './shared/utils/env-boolean';

const packageJson = readFileSync('package.json', 'utf8');
const version = JSON.parse(packageJson).version;

export default defineNuxtConfig({
  compatibilityDate: '2024-11-01',
  // Avoid clashes when `.nuxt` was previously created as root (`sudo npm run dev`).
  buildDir: process.env.NUXT_BUILD_DIR || '.nuxt',
  devtools: { enabled: process.env.NUXT_DEVTOOLS !== 'false' },

  future: {
    compatibilityVersion: 4
  },

  ssr: true,

  app: {
    head: {
      link: [
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.svg' }
      ],
      script: [
        { src: '/locale-bootstrap.js', tagPosition: 'head' },
      ],
    }
  },
  routeRules: {
    '/docs/**': { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' } },
    '/**': {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'X-DNS-Prefetch-Control': 'off',
      },
    },
  },

  features: {
    inlineStyles: false,
    devLogs: false,
  },

  build: {
    transpile: ['vuetify'],
  },

  css: [
    '@/assets/brand-tokens.css',
    '@/assets/global.css',
  ],
  modules: ['@nuxt/fonts', 'vuetify-nuxt-module', '@nuxt/eslint', 'nuxt-auth-utils'],

  vuetify: {
    moduleOptions: {
      prefixComposables: true,
      ssrClientHints: {
        reloadOnFirstRequest: false,
        viewportSize: true,
        prefersColorScheme: false,
        prefersColorSchemeOptions: {
          useBrowserThemeOnly: false,
        },
      },
      styles: {
        configFile: 'assets/settings.scss',
      },
    },
  },

  auth: {
    // @ts-expect-error - 'github' is a valid runtime option but not in ModuleOptions types
    github: {
      enabled: true,
      clientId: '',
      clientSecret: ''
    }
  },
  nitro: {
    plugins: [
      'plugins/http-agent',
      'plugins/db-init',
      'plugins/security',
      'plugins/dev-auth-hint',
    ],
  },
  vite: {
    // Avoid EACCES when node_modules/.cache/vite was created by `sudo npm run dev`
    cacheDir: process.env.NUXT_VITE_CACHE_DIR || '.vite-cache',
    ssr: {
      noExternal: ['vuetify'],
    },
  },
  runtimeConfig: {
    githubToken: '',
    githubBillingToken: '',     // NUXT_GITHUB_BILLING_TOKEN — dedicated classic PAT for billing endpoints (manage_billing:enterprise + SSO-authorized). Absent → Billing tab is hidden.
    billingEnterprise: '',      // NUXT_BILLING_ENTERPRISE — enterprise slug to query for billing (overrides dashboard scope; needed when an org's billing is consolidated at an enterprise).
    githubApiBaseUrl: '',       // NUXT_GITHUB_API_BASE_URL — override for GHE.com (e.g. https://api.SUBDOMAIN.ghe.com)
    aiBaseUrl: 'https://api.openai.com/v1',  // NUXT_AI_BASE_URL — any OpenAI-compatible endpoint (OpenAI, Azure OpenAI /openai/v1, Ollama, LiteLLM, OpenRouter...)
    aiApiKey: '',  // NUXT_AI_API_KEY — API key sent as a Bearer token. Server-only.
    aiModel: 'gpt-4o',  // Model or deployment name for AI chat (NUXT_AI_MODEL)
    aiMaxToolRounds: '5',  // Max tool-calling iterations (NUXT_AI_MAX_TOOL_ROUNDS)
    // GitHub App credentials (alternative to PAT — works with any OAuth provider)
    githubAppId: '',            // NUXT_GITHUB_APP_ID — numeric App ID (preferred); GitHub also accepts the Client ID (NUXT_OAUTH_GITHUB_CLIENT_ID)
    githubAppPrivateKey: '',    // NUXT_GITHUB_APP_PRIVATE_KEY (PEM, \n-escaped)
    logLevel: process.env.NUXT_LOG_LEVEL || 'info',
    logFormat: process.env.NUXT_LOG_FORMAT || '',
    logRequests: process.env.NUXT_LOG_REQUESTS || 'false',
    session: {
      maxAge: 60 * 60 * 6,
      password: '',
    },
    oauth: {
      github: { clientId: '', clientSecret: '' },
      google: { clientId: '', clientSecret: '' },
      microsoft: { clientId: '', clientSecret: '', tenant: '' },
      auth0: { clientId: '', clientSecret: '', domain: '' },
      keycloak: { clientId: '', clientSecret: '', serverUrl: '', realm: '' }
    },
    authorizedUsers: '',
    authorizedEmailDomains: '',
    // Opt-in allowlist (NUXT_USAGE_ADMINS). Empty = no row restriction.
    usageAdmins: '',
    auditLogEnabled: process.env.NUXT_AUDIT_LOG_ENABLED || 'false',
    public: {
      isDataMocked: isEnvTruthy(process.env.NUXT_PUBLIC_IS_DATA_MOCKED),
      scope: 'organization',
      githubOrg: '',
      githubEnt: '',
      githubTeam: '',
      usingGithubAuth: isEnvTruthy(process.env.NUXT_PUBLIC_USING_GITHUB_AUTH),
      requireAuth: isEnvTruthy(process.env.NUXT_PUBLIC_REQUIRE_AUTH),
      authProviders: process.env.NUXT_PUBLIC_AUTH_PROVIDERS || '',
      version,
      isPublicApp: false,
      deployInfo: process.env.NUXT_PUBLIC_DEPLOY_INFO || '',
      useLegacyApi: isEnvTruthy(process.env.USE_LEGACY_API),
      // Existing deploys set NUXT_PUBLIC_ENABLE_HISTORICAL_MODE. DATABASE_URL also enables it.
      enableHistoricalMode: isEnvTruthy(process.env.NUXT_PUBLIC_ENABLE_HISTORICAL_MODE) || !!process.env.DATABASE_URL,
      hiddenTabs: process.env.NUXT_PUBLIC_HIDDEN_TABS !== undefined
        ? process.env.NUXT_PUBLIC_HIDDEN_TABS
        : 'my usage,billing',
      enableAiChat: process.env.NUXT_PUBLIC_ENABLE_AI_CHAT === undefined
        ? true
        : isEnvTruthy(process.env.NUXT_PUBLIC_ENABLE_AI_CHAT),
      entraClientId: process.env.NUXT_PUBLIC_ENTRA_CLIENT_ID || '',
      entraTenantId: process.env.NUXT_PUBLIC_ENTRA_TENANT_ID || '',
      enterprisePremiumQuota: Number(process.env.NUXT_PUBLIC_ENTERPRISE_PREMIUM_QUOTA) || 1000,
      aiCreditsMonthlyQuota: Number(process.env.NUXT_PUBLIC_AI_CREDITS_MONTHLY_QUOTA) || 0,
      copilotSeatUnitPrice: process.env.NUXT_PUBLIC_COPILOT_SEAT_UNIT_PRICE !== undefined
        ? Number(process.env.NUXT_PUBLIC_COPILOT_SEAT_UNIT_PRICE) || 0
        : 18,
      docsUrl: process.env.NUXT_PUBLIC_DOCS_URL || '/docs',
      premiumCreditsFetchEnabled: process.env.NUXT_PUBLIC_PREMIUM_CREDITS_FETCH_ENABLED === undefined
        ? true
        : isEnvTruthy(process.env.NUXT_PUBLIC_PREMIUM_CREDITS_FETCH_ENABLED),
      aiCreditsFetchEnabled: process.env.NUXT_PUBLIC_AI_CREDITS_FETCH_ENABLED === undefined
        ? true
        : isEnvTruthy(process.env.NUXT_PUBLIC_AI_CREDITS_FETCH_ENABLED),
      showAiAdoptionCohorts: isEnvTruthy(process.env.NUXT_PUBLIC_SHOW_AI_ADOPTION_COHORTS),
      adoptionIdeOnly: isEnvTruthy(process.env.NUXT_PUBLIC_ADOPTION_IDE_ONLY),
      brandLogoPath: process.env.NUXT_PUBLIC_BRAND_LOGO_PATH || APP_BRANDING_DEFAULTS.logoPath,
      brandLogoAlt: process.env.NUXT_PUBLIC_BRAND_LOGO_ALT || APP_BRANDING_DEFAULTS.logoAlt,
      brandAppName: process.env.NUXT_PUBLIC_BRAND_APP_NAME || APP_BRANDING_DEFAULTS.appName,
      brandMetaDescription: process.env.NUXT_PUBLIC_BRAND_META_DESCRIPTION || APP_BRANDING_DEFAULTS.metaDescription,
      brandFooterProjectUrl: process.env.NUXT_PUBLIC_BRAND_FOOTER_PROJECT_URL || APP_BRANDING_DEFAULTS.footerProjectUrl,
      brandFaviconPath: process.env.NUXT_PUBLIC_BRAND_FAVICON_PATH || APP_BRANDING_DEFAULTS.faviconPath,
      announcementMessage: process.env.NUXT_PUBLIC_ANNOUNCEMENT_MESSAGE || '',
    }
  }
})
