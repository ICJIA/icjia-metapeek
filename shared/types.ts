/**
 * @fileoverview Shared TypeScript types for meta tags, diagnostics, and scoring.
 * Isomorphic — no browser or framework dependencies.
 *
 * @module shared/types
 */

/**
 * Parsed meta tags from HTML. Includes standard meta, Open Graph, Twitter Card,
 * and structured data. Nested objects (og, twitter, etc.) are always present.
 */
export interface MetaTags {
  /** Basic meta tags */
  title?: string;
  description?: string;
  viewport?: string;
  robots?: string;
  canonical?: string;
  favicon?: string;
  themeColor?: string;

  // Additional SEO tags
  author?: string;
  keywords?: string;
  language?: string;
  generator?: string;
  htmlLang?: string;

  // Open Graph tags
  og: {
    title?: string;
    description?: string;
    type?: string;
    url?: string;
    image?: string;
    imageAlt?: string;
    imageWidth?: string;
    imageHeight?: string;
    imageType?: string;
    siteName?: string;
    locale?: string;
    updatedTime?: string;
    video?: string;
    audio?: string;
  };

  // Facebook-specific tags
  facebook: {
    appId?: string;
    admins?: string;
  };

  // Article tags (for og:type="article")
  article: {
    author?: string;
    publishedTime?: string;
    modifiedTime?: string;
    section?: string;
    tags?: string[];
  };

  // Twitter/X Card tags
  twitter: {
    card?: string;
    site?: string;
    creator?: string;
    title?: string;
    description?: string;
    image?: string;
    imageAlt?: string;
    label1?: string;
    data1?: string;
    label2?: string;
    data2?: string;
  };

  // Pinterest tags
  pinterest: {
    description?: string;
  };

  // Apple/iOS tags
  apple: {
    mobileWebAppCapable?: string;
    mobileWebAppTitle?: string;
    mobileWebAppStatusBarStyle?: string;
    touchIcon?: string;
  };

  // Microsoft tags
  microsoft: {
    tileImage?: string;
    tileColor?: string;
  };

  // JSON-LD Structured Data
  structuredData: Array<Record<string, unknown>>;

  // SEO Insights — additional parsed data for advisory checks
  seoInsights: {
    charset?: string;
    hreflangLinks: Array<{ lang: string; href: string }>;
    preconnectHints: string[];
    dnsPrefetchHints: string[];
    h1Tags: string[];
    duplicates: { title: number; description: number; canonical: number };
    detectedTech: Array<{ name: string; category: string; evidence: string }>;
    detectedAnalytics: Array<{ name: string; evidence: string }>;
  };
}

/**
 * Result for a single diagnostic check (e.g. title, description).
 */
export interface DiagnosticResult {
  status: "green" | "yellow" | "red";
  icon: "check" | "warning" | "error";
  message: string;
  suggestion?: string;
}

/**
 * Full diagnostics for all meta tag categories plus overall status.
 */
export interface Diagnostics {
  overall: DiagnosticResult;
  title: DiagnosticResult;
  description: DiagnosticResult;
  ogTags: DiagnosticResult;
  ogImage: DiagnosticResult;
  twitterCard: DiagnosticResult;
  canonical: DiagnosticResult;
  robots: DiagnosticResult;
}

/**
 * Result of image dimension analysis from ImageAnalysis component.
 */
export interface ImageAnalysisResult {
  width: number;
  height: number;
  overallStatus: "optimal" | "acceptable" | "issues" | null;
  /** Browser could not load the image (client-side signal; may be hotlink protection). */
  loadFailed?: boolean;
  /** Server-verified reachability of the og:image URL (API-side probe). */
  reachable?: boolean;
  /** Content-Type reported by the og:image URL when probed server-side. */
  contentType?: string;
}

/**
 * Score and status for a single diagnostic category.
 */
export interface ScoreCategory {
  name: string;
  score: number;
  maxScore: number;
  status: "pass" | "warning" | "fail";
  weight: number;
  issues: string[];
}

/**
 * Complete meta tag score with category breakdown and letter grade.
 */
export interface MetaScore {
  overall: number;
  categories: {
    title: ScoreCategory;
    description: ScoreCategory;
    openGraph: ScoreCategory;
    ogImage: ScoreCategory;
    twitterCard: ScoreCategory;
    canonical: ScoreCategory;
    robots: ScoreCategory;
  };
  totalIssues: number;
  grade: "A" | "B" | "C" | "D" | "F";
  /** True when a red og:image capped the overall score (automatic F). */
  gated: boolean;
  /** Human-readable explanation shown alongside a gated score. */
  gateReason?: string;
}

/**
 * Status of a single AI readiness check.
 */
export interface AiReadinessCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'na';
  message: string;
  suggestion?: string;
  /** Source data for this check (displayed in the UI for transparency) */
  detail?: string;
}

/**
 * Complete AI readiness assessment result.
 */
export interface AiReadinessResult {
  verdict: 'ready' | 'partial' | 'not-ready';
  checks: readonly AiReadinessCheck[];
}

/**
 * Status of a single SEO insight check (advisory, non-scoring).
 */
export interface SeoInsightCheck {
  id: string;
  label: string;
  status: 'pass' | 'info' | 'warn' | 'na';
  message: string;
  suggestion?: string;
  detail?: string;
}

/**
 * Complete SEO insights result (informational only — does not affect score).
 */
export interface SeoInsightsResult {
  checks: readonly SeoInsightCheck[];
  summary: { pass: number; info: number; warn: number; na: number };
  /** Can search engines index the page, and what stops them if not. */
  indexability?: import("./indexability").IndexabilityResult;
}

/**
 * Result of looking for the site's XML sitemap (from /api/ai-check).
 */
export interface SitemapCheckResult {
  /** The sitemap URL that was looked up. */
  url: string;
  /** True when robots.txt declared it; false when /sitemap.xml was guessed. */
  declaredInRobots: boolean;
  status: "found" | "missing" | "too-large" | "not-checked";
  /** Why a declared sitemap was not read (compressed, on another site). */
  reason?: string;
  kind?: "urlset" | "index" | "unknown";
  entryCount?: number;
  /** Whether the analyzed page is listed; null when it could not be determined. */
  containsPage?: boolean | null;
}

/**
 * Response from /api/ai-check endpoint.
 */
export interface AiCheckResponse {
  ok: boolean;
  robotsTxt: string | null;
  llmsTxt: string | null;
  /** Raw /.well-known/ard.json, null when the site has none. */
  ardJson?: string | null;
  sitemap?: SitemapCheckResult | null;
  /**
   * Server-side probe of the page's og:image, when the request named one.
   * Null when no image was sent or nothing definite was learned.
   */
  image?: Pick<ImageAnalysisResult, "reachable" | "contentType"> | null;
}

/** GET /api/image-probe — the og:image probe on its own (Paste HTML mode). */
export interface ImageProbeResponse {
  ok: boolean;
  image: AiCheckResponse["image"];
}
