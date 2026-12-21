/**
 * @fileoverview Validates JSON-LD structured data against the properties
 * search engines need for each schema.org type: "required" ones without which
 * a rich result cannot be shown, and "recommended" ones that improve it.
 *
 * This is deliberately a small, hand-maintained table of the types that
 * actually earn rich results or matter for a public-sector site — not a full
 * schema.org validator. Unknown types are reported as present and unchecked.
 *
 * @module shared/structured-data
 */

interface TypeSpec {
  required: readonly string[];
  recommended: readonly string[];
  /** At least one of these must be present (e.g. Product needs offers or a rating). */
  oneOf?: readonly string[];
}

const ARTICLE: TypeSpec = {
  required: ["headline"],
  recommended: ["image", "datePublished", "dateModified", "author"],
};

const ORGANIZATION: TypeSpec = {
  required: ["name"],
  recommended: ["url", "logo"],
};

const LOCAL_BUSINESS: TypeSpec = {
  required: ["name", "address"],
  recommended: ["telephone", "url", "openingHoursSpecification"],
};

const EVENT: TypeSpec = {
  required: ["name", "startDate", "location"],
  recommended: ["endDate", "description", "image", "organizer"],
};

/** Property requirements by schema.org type. */
const TYPE_SPECS: Readonly<Record<string, TypeSpec>> = {
  Article: ARTICLE,
  NewsArticle: ARTICLE,
  BlogPosting: ARTICLE,
  TechArticle: ARTICLE,
  Report: ARTICLE,
  ScholarlyArticle: ARTICLE,
  WebPage: { required: ["name"], recommended: ["description", "url"] },
  WebSite: { required: ["name", "url"], recommended: ["potentialAction"] },
  Organization: ORGANIZATION,
  GovernmentOrganization: ORGANIZATION,
  NGO: ORGANIZATION,
  Corporation: ORGANIZATION,
  EducationalOrganization: ORGANIZATION,
  LocalBusiness: LOCAL_BUSINESS,
  GovernmentOffice: LOCAL_BUSINESS,
  Person: { required: ["name"], recommended: ["url", "jobTitle"] },
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  HowTo: { required: ["name", "step"], recommended: ["image", "totalTime"] },
  Product: {
    required: ["name"],
    recommended: ["image", "description", "brand"],
    oneOf: ["offers", "review", "aggregateRating"],
  },
  Event: EVENT,
  VideoObject: {
    required: ["name", "thumbnailUrl", "uploadDate"],
    recommended: ["description", "duration", "contentUrl"],
  },
  Recipe: {
    required: ["name", "image"],
    recommended: ["recipeIngredient", "recipeInstructions", "author"],
  },
  JobPosting: {
    required: ["title", "description", "datePosted", "hiringOrganization", "jobLocation"],
    recommended: ["validThrough", "employmentType", "baseSalary"],
  },
  Dataset: {
    required: ["name", "description"],
    recommended: ["creator", "license", "distribution"],
  },
  Course: { required: ["name", "description"], recommended: ["provider"] },
  SoftwareApplication: {
    required: ["name"],
    recommended: ["operatingSystem", "applicationCategory"],
    oneOf: ["offers", "aggregateRating", "review"],
  },
  WebApplication: {
    required: ["name"],
    recommended: ["operatingSystem", "applicationCategory", "offers"],
  },
};

export interface StructuredDataFinding {
  /** The item's schema.org type, e.g. "Article". */
  type: string;
  /** False when MetaPeek has no property table for this type. */
  known: boolean;
  missingRequired: string[];
  missingRecommended: string[];
  /** Structural problems, e.g. a breadcrumb item without a position. */
  problems: string[];
}

const MAX_ITEMS = 100;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A property counts as present when it holds something non-empty. */
function has(item: Record<string, unknown>, prop: string): boolean {
  const value = item[prop];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
}

/** Strips a schema.org URL prefix: "https://schema.org/Article" → "Article". */
function typeName(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  return raw.trim().replace(/^https?:\/\/schema\.org\//i, "");
}

/** Type-specific structural checks beyond "is the property there". */
function structuralProblems(type: string, item: Record<string, unknown>): string[] {
  const problems: string[] = [];

  if (type === "BreadcrumbList") {
    const elements = asArray(item.itemListElement);
    elements.forEach((el, i) => {
      if (!isObject(el)) {
        problems.push(`itemListElement[${i}] is not an object`);
        return;
      }
      if (!has(el, "position")) problems.push(`itemListElement[${i}] has no position`);
      const named = has(el, "name") || (isObject(el.item) && has(el.item, "name"));
      if (!named) problems.push(`itemListElement[${i}] has no name`);
    });
  }

  if (type === "FAQPage") {
    asArray(item.mainEntity).forEach((q, i) => {
      if (!isObject(q)) {
        problems.push(`mainEntity[${i}] is not an object`);
        return;
      }
      if (!has(q, "name")) problems.push(`mainEntity[${i}] (Question) has no name`);
      const answer = q.acceptedAnswer;
      const answered = asArray(answer).some((a) => isObject(a) && has(a, "text"));
      if (!answered) problems.push(`mainEntity[${i}] has no acceptedAnswer.text`);
    });
  }

  for (const dateProp of ["datePublished", "dateModified", "startDate", "uploadDate", "datePosted"]) {
    const value = item[dateProp];
    if (typeof value === "string" && value.trim() && Number.isNaN(Date.parse(value))) {
      problems.push(`${dateProp} is not a valid ISO 8601 date`);
    }
  }

  return problems;
}

/** Collects every typed item, descending into @graph. */
function collectItems(data: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (items.length >= MAX_ITEMS || !isObject(node)) return;
    if (Array.isArray(node["@graph"])) {
      for (const child of node["@graph"]) visit(child);
    }
    if (node["@type"] !== undefined) items.push(node);
  };
  for (const node of data) visit(node);
  return items;
}

/**
 * Validates every JSON-LD item on the page.
 *
 * @param structuredData - Parsed JSON-LD objects (MetaTags.structuredData)
 * @returns One finding per typed item (an item with several types yields one
 *   finding per type), capped at 100 items
 */
export function validateStructuredData(
  structuredData: readonly Record<string, unknown>[],
): StructuredDataFinding[] {
  const findings: StructuredDataFinding[] = [];

  for (const item of collectItems(structuredData)) {
    const types = asArray(item["@type"])
      .map(typeName)
      .filter((t): t is string => t !== null);

    for (const type of types) {
      // The type is the page's word. Looked up plainly, "constructor" or
      // "toString" found Object.prototype's member, which is not a spec.
      const spec = Object.hasOwn(TYPE_SPECS, type) ? TYPE_SPECS[type] : undefined;
      if (!spec) {
        findings.push({
          type,
          known: false,
          missingRequired: [],
          missingRecommended: [],
          problems: [],
        });
        continue;
      }

      const missingRequired = spec.required.filter((p) => !has(item, p));
      if (spec.oneOf && !spec.oneOf.some((p) => has(item, p))) {
        missingRequired.push(spec.oneOf.join(" or "));
      }

      findings.push({
        type,
        known: true,
        missingRequired,
        missingRecommended: spec.recommended.filter((p) => !has(item, p)),
        problems: structuralProblems(type, item),
      });
    }
  }

  return findings;
}
