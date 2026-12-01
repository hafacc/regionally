// What search engines and link previews read. Their URLs must be absolute,
// so they name the live site rather than BASE_PATH.

/** The live site's origin, with no trailing slash. */
export const SITE_URL = "https://regionally.hafa.cc";
/** The site's name. */
export const SITE_NAME = "Regionally";
/** The landing page's title. */
export const SITE_TITLE = "Regionally: paint the US into regions";
/** The one-sentence description used by search results and previews. */
export const SITE_DESCRIPTION =
  "Paint the 50 states into regions the way you see them, then see where everyone's answers agree.";
/** The link-preview image, 1200 by 630. */
export const OG_IMAGE = {
  url: `${SITE_URL}/og.png`,
  width: 1200,
  height: 630,
  alt: "Regionally: paint the US into regions",
} as const;

const REPO_URL = "https://github.com/hafacc/regionally";

/** The schema.org description of the app. */
export const SITE_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  description: SITE_DESCRIPTION,
  applicationCategory: "EducationalApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires JavaScript",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  sameAs: [REPO_URL],
  license: `${REPO_URL}/blob/main/LICENSE`,
} as const;
