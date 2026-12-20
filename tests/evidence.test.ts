import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adjustedConfidence,
  adjustedCoverSeverity,
  alignCompletedNote,
  alignStepNote,
  cartAdvanced,
  cartPageReady,
  cartStepUrl,
  cartSurfaceReady,
  ADD_CONFIRM_MS,
  COVER_BYTE_CAP,
  bookTitleFromCard,
  cardNeedsLanguage,
  cleanPersonaEvidence,
  coverProbePlan,
  issueRecommendation,
  isSectionHeading,
  MISSING_COVER_RECOMMENDATION,
  normalizeModelFinding,
  openedEditionNote,
  unfinishedCartNote,
  unsubmittedSearchNote,
  redundantSearchStep,
  editionRedirect,
  resultPreference,
  sameResultsStep,
  stepNote,
  languageNearIsbn,
  matchingShot,
  payloadReadPlan,
  productCoverIssue,
  reportSurface,
  shouldSubmitSearch,
  cartIsEmpty,
  cartSignal,
  changedSearch,
  cleanStepNote,
  groundStrength,
  applyPlaceholderCovers,
  composeVisibleCard,
  dedupeCoverImages,
  coverBytesLookPlaceholder,
  coverSampleLooksMissing,
  greyTextPlaceholderSample,
  placeholderIconSample,
  mergeHomepageCoverFindings,
  coverPlaceholder,
  isMenuLabel,
  unrelatedResult,
  isTransientLoadingLimitation,
  completionSupported,
  abandonsToHome,
  dedupeFindings,
  directProductJump,
  foreignEdition,
  languageFromEmbedded,
  foreignSubtitle,
  identicalShot,
  isInternalLimitNote,
  productFailureNote,
  searchSubmitBlock,
  userStepNote,
  withLanguageTokens,
  wrongEditionNote,
  productLoadError,
  productPagePending,
  productShotDecision,
  upstreamImageUrl,
  visiblePageText,
  isAgentLimitation,
  isUnlistedNavigation,
  isAgentProblem,
  isAgentSideFinding,
  isGenericFinding,
  detailVisible,
  isTransientLoadingFinding,
  resultClickRejection,
  placeIssues,
  resultPageIssues,
  resultsVisible,
  specificResultNote,
  taskKind,
} from "../lib/evidence.ts";
import { actionKey, alternatingRejection, pageFingerprint, repeatRejection } from "../lib/progress.ts";
import { findingContradictsScreenshot, isSearchField, pickSuggestion, suggestionRows, type SuggestionCandidate } from "../lib/suggestions.ts";
import { newSiteError } from "../lib/evidence.ts";
import { fallbackModelList, isTransientFetchError, retryWouldExceed } from "../lib/llm.ts";
import { geminiResponseSchema } from "../lib/json-schema.ts";
import { DiscoveryOutput } from "../lib/schemas.ts";

test("completion needs a new url, results, or a genuinely different screen", () => {
  const home = {
    startUrl: "https://www.bookswagon.com/",
    endUrl: "https://www.bookswagon.com/",
    startTitle: "Buy Books Online",
    endTitle: "Buy Books Online",
    startText: "Search for books by title author",
    endText: "Search for books by title author",
  };
  assert.equal(completionSupported(home), false);
  assert.equal(
    completionSupported({
      ...home,
      endUrl: "https://www.bookswagon.com/search-books/notebook",
      successCriteria: "Search results show books and prices",
    }),
    false,
  );
  assert.equal(
    completionSupported({
      ...home,
      endUrl: "https://www.oyorooms.com/search?location=Delhi",
      endTitle: "Hotels in Delhi",
      endText: "skeleton skeleton skeleton",
      successCriteria: "Hotels in Delhi are displayed with prices and ratings",
      stillLoading: true,
    }),
    false,
  );
  const delhi = "288 OYOs in Delhi, India Hotel One rating 4.2 ₹529 Hotel Two rating 4.6 ₹799 ".repeat(6);
  assert.equal(resultsVisible(delhi), true);
  assert.equal(
    completionSupported({
      ...home,
      endUrl: "https://www.oyorooms.com/search?location=Delhi",
      endTitle: "Hotels in Delhi",
      endText: delhi,
      successCriteria: "Hotels in Delhi are displayed with prices and ratings",
    }),
    true,
  );
  assert.equal(
    completionSupported({
      ...home,
      endTitle: "notebook - Books",
      endText: "Showing 24 results for notebook hardcover paperback fiction ".repeat(8),
    }),
    true,
  );
  const bangalore = {
    ...home,
    endUrl: "https://www.oyorooms.com/search?location=Bangalore",
    endTitle: "Hotels in Bangalore Starting @ Rs 712",
    endText: "1 Room, 1 Guest 299 OYOs in Bangalore, Karnataka, India Rs 712 Rs 682 rating 4.2",
    taskTitle: "Search domestic hotels using quick city buttons",
    scenario: "The traveller looks for a hotel in Bangalore.",
    taskHints: ["find stays in Bangalore"],
  };
  assert.equal(taskKind({ title: bangalore.taskTitle, successCriteria: "The page transitions or displays properties relevant to Bangalore." }), "search");
  assert.equal(resultsVisible("Rs 712 and Rs 682"), true);
  assert.equal(
    completionSupported({ ...bangalore, successCriteria: "The page transitions or displays properties relevant to Bangalore." }),
    true,
  );
  assert.equal(
    completionSupported({
      ...home,
      endUrl: "https://www.example.com/search?q=goa",
      endTitle: "Stays in Goa",
      endText: "42 stays in Goa Rs 2100 Rs 1800 rating 4.5",
      taskTitle: "Plan a weekend away",
      successCriteria: "The page shows stays for the weekend.",
    }),
    true,
  );
  assert.equal(taskKind({ title: "Add one book to the cart" }), "cart");
  assert.equal(taskKind({ title: "Add a trending non-fiction book to the shopping cart" }), "cart");
  assert.equal(taskKind({ title: "Find a book", scenario: "Search for it, open a result, and add it to the cart." }), "cart");
  assert.equal(taskKind({ title: "Find a book", successCriteria: "The cart contains the book." }), "cart");
  assert.equal(taskKind({ title: "Search domestic hotels using quick city buttons", taskTitle: "Add a trending non-fiction book to the shopping cart" } as { title?: string }), "search");
  assert.equal(cartAdvanced("Cart (0) Shop", "Added to your bag. Cart (1)"), true);
  assert.equal(cartAdvanced("Cart (1)", "Cart (1)"), false);
  assert.equal(
    completionSupported({
      ...home,
      taskTitle: "Add one book to the cart",
      successCriteria: "The bag contains the book.",
      endUrl: "https://www.bookswagon.com/cart",
      endTitle: "Shopping Cart",
      startText: "Search for books",
      endText: "Shopping Cart The Alchemist Rs 399 qty 1 Proceed to Checkout",
    }),
    true,
  );
  assert.equal(
    completionSupported({
      ...home,
      taskTitle: "Add one book to the cart",
      successCriteria: "The bag contains the book.",
      endUrl: "https://www.bookswagon.com/book/the-alchemist/1",
      endText: "Added to your bag. Cart (1) The Alchemist Go to Cart",
    }),
    false,
  );
  assert.equal(
    completionSupported({
      ...home,
      taskTitle: "Add one book to the cart",
      startText: "Cart (0)",
      endText: "Cart (0) still empty",
    }),
    false,
  );
  const bookTask = {
    ...home,
    taskTitle: "Find and add a bestselling fiction book to the cart",
    successCriteria: "The cart contains the book.",
    endUrl: "https://www.bookswagon.com/search-books/atomic-habits",
    endTitle: "atomic habits",
    endText: "193 titles found Atomic Habits Telugu Rs 499 Rs 399 rating 0.0 No Image Available",
  };
  assert.equal(taskKind({ title: bookTask.taskTitle, successCriteria: bookTask.successCriteria }), "cart");
  assert.equal(completionSupported(bookTask), false);
  assert.equal(detailVisible(bookTask.endText, bookTask.endUrl), false);
  assert.equal(
    specificResultNote(bookTask.endText, bookTask.endTitle, "Atomic Habits"),
    "Atomic Habits results loaded with 193 titles found, prices and ratings.",
  );
  assert.equal(
    specificResultNote("Add To Cart Buy Now Rs 339", "Atomic Habits: Chote Badlav", "Atomic Habits", "product", { n: "193", noun: "titles found" }),
    "Opened the Atomic Habits product page. The search listed 193 titles found.",
  );
  const englishCard = "32% OFFAtomic HabitsJames Clear4.8₹339₹499";
  const expCard = "35% OFFAtomic Habits (EXP)James Clear0.0₹1490₹2292";
  const cards = [
    englishCard,
    expCard,
    "No Image Available Atomic Habits Tamil ₹210",
    "Atomic Habits Telugu ₹180",
    "Atomic Habits Hindi ₹160",
    "മലയാളം Atomic Habits ₹120",
    "Language Hindi Tamil Telugu Malayalam",
  ];
  const issues = resultPageIssues("Atomic Habits", cards);
  const languages = issues.find((issue) => issue.title.includes("other-language"));
  assert.ok(languages);
  for (const lang of ["Hindi", "Tamil", "Telugu", "Malayalam"]) assert.match(languages?.observation || "", new RegExp(lang));
  assert.equal(languages?.severity, 2);
  const zero = issues.find((issue) => issue.title.includes("0.0"));
  assert.match(zero?.observation || "", /shows 0\.0/);
  assert.ok((zero?.severity || 0) <= 2);
  assert.ok(issues.some((issue) => /No Image Available/.test(issue.observation)));
  assert.equal(resultPageIssues("Mumbai", ["Language Hindi Tamil Telugu Malayalam", "Filters"]).length, 0);
  assert.equal(resultClickRejection("Atomic Habits", englishCard, [englishCard, expCard]), null);
  assert.equal(resultClickRejection("Atomic Habits", expCard, [englishCard, expCard]), null);
  assert.equal(resultClickRejection("Atomic Habits", expCard, [englishCard, expCard], 1), null);
  assert.equal(resultClickRejection("Atomic Habits", "Atomic Habits Hindi ₹160", ["Atomic Habits Hindi ₹160"]), null);
  assert.match(resultClickRejection("Atomic Habits", "Atomic Habits Hindi ₹160", [englishCard, "Atomic Habits Hindi ₹160"]) || "", /Open “32% OFFAtomic Habits/);
  assert.equal(isAgentLimitation("The test agent encountered limitations when trying to filter out other-language editions automatically."), true);
  assert.equal(isAgentLimitation("The cart does not show which edition was added."), false);
  assert.equal(
    completionSupported({
      ...home,
      taskTitle: "Find a stay in Goa and open a listing",
      successCriteria: "The listing shows the price.",
      endUrl: "https://www.oyorooms.com/search?location=Goa",
      endText: "80 OYOs in Goa Rs 900 Rs 1200",
    }),
    false,
  );
  assert.equal(
    completionSupported({
      ...home,
      taskTitle: "Find a stay in Goa and open a listing",
      successCriteria: "The listing shows the price.",
      endUrl: "https://www.oyorooms.com/16064-hotel",
      endTitle: "Hotel Calangute",
      endText: "Select room Deluxe Rs 1800 rating 4.4",
    }),
    true,
  );
  assert.equal(
    isGenericFinding({
      title: "Search mixes in other-language editions",
      observation: "Results for Atomic Habits include Telugu and Tamil editions that do not match the query.",
    }),
    false,
  );
  assert.equal(
    isTransientLoadingFinding({
      title: "A result has no product image",
      observation: "One Atomic Habits row says No Image Available, so the edition cannot be identified.",
    }),
    false,
  );
  const claimed = alignCompletedNote(
    "Hotels in Delhi are displayed with prices and ratings on the search results page",
    "skeleton",
    true,
    false,
  );
  assert.equal(claimed.status, "partial");
  assert.match(claimed.notes, /placeholders/);
  assert.equal(
    isTransientLoadingFinding({
      title: "Placeholder skeleton loader lacks status visibility during search",
      observation: "The results view shows grey skeleton cards for a moment before hotels appear.",
    }),
    true,
  );
  assert.equal(
    isTransientLoadingFinding({
      title: "Results were still placeholders after the wait",
      observation: "The page was still showing skeleton placeholders when the wait ended.",
    }),
    false,
  );
  assert.equal(
    isGenericFinding({
      title: "Dense Filtering Sidebar with Multiple Nested Elements",
      observation: "The filter sidebar packs neighbourhood pills, price sliders and checkboxes tightly and causes cognitive overload.",
      recommendation: "Use collapsible sections.",
    }),
    true,
  );
  assert.equal(
    isGenericFinding({
      title: "City shortcut does not fill the search box",
      observation: "Clicking Bangalore leaves Where to? empty and the page says Please select a destination.",
    }),
    false,
  );
  const chennai = "139 OYOs in Chennai Hotel One rating 4.2 ₹1200 Hotel Two rating 4.5 ₹980";
  assert.equal(specificResultNote(chennai, "Hotels in Chennai"), "Chennai results loaded with 139 OYOs, prices and ratings.");
  const mumbaiTitle = "Hotels in Mumbai Starting @ ₹441 - Upto 88% OFF on 114 Mumbai Hotels";
  const mumbaiBody = "1 Room, 1 Guest Search Filters 114 OYOs in Mumbai, Maharashtra, India Price ₹441 ₹8900 rating 4.3 Hotel Two ₹2100 rating 4.1";
  assert.equal(
    specificResultNote(mumbaiBody, mumbaiTitle, "Mumbai, Maharashtra, India"),
    "Mumbai results loaded with 114 OYOs, prices and ratings.",
  );
  assert.equal(specificResultNote(mumbaiBody, mumbaiTitle), "Mumbai results loaded with 114 OYOs, prices and ratings.");
  assert.equal(
    specificResultNote("1 Room, 1 Guest Price ₹441 rating 4.2", mumbaiTitle, "Mumbai, Maharashtra, India"),
    "Mumbai results loaded with prices and ratings.",
  );
  assert.equal(specificResultNote("1 Room, 1 Guest", mumbaiTitle), "Results loaded with prices.");
  const aligned = alignCompletedNote("Hotels are displayed with prices and ratings.", chennai, false, true, "Hotels in Chennai");
  assert.equal(aligned.status, "completed");
  assert.equal(aligned.notes, "Chennai results loaded with 139 OYOs, prices and ratings.");
  assert.equal(
    adjustedConfidence({
      confidence: "high",
      evidence_type: "ai_interpretation",
      title: "Dense sidebar",
      observation: "The layout feels busy.",
    }),
    "medium",
  );
});

test("timeouts and agent loops are not site findings", () => {
  assert.equal(isAgentProblem("locator.click: Timeout 8000ms exceeded"), true);
  assert.equal(isAgentProblem("That control was no longer on the page."), true);
  assert.equal(isAgentProblem("HTTP 404"), false);
  assert.equal(
    isAgentSideFinding({
      title: "Click timeout on product list item",
      observation: "The click timed out after 8s on a stale target.",
    }),
    true,
  );
  assert.equal(
    isAgentSideFinding({
      title: "Search loop or step redundancy",
      observation: "The same city link and Search were clicked again.",
    }),
    true,
  );
  assert.equal(
    isAgentSideFinding({
      title: "City shortcuts do not fill the search box",
      observation: "Clicking Bangalore leaves the destination empty and the page says to select a destination, with no hint of how.",
    }),
    false,
  );
});

test("alternating city and search clicks are rejected as a loop", () => {
  const city = actionKey({ type: "click", targetId: "e1", label: "Mumbai" });
  const search = actionKey({ type: "click", targetId: "e2", label: "Search" });
  assert.equal(alternatingRejection([city, search], city), null);
  assert.match(alternatingRejection([city, search, city], search) || "", /alternating/);
  assert.match(alternatingRejection([city, search, city, search], city) || "", /alternating|already repeated/);
});

test("a div and span suggestion popup is detected, including the OYO row shape", () => {
  const row = (id: string, text: string, hint: string, ancestorHint: string): SuggestionCandidate => ({
    id,
    text,
    hint,
    role: "",
    tag: "span",
    nearInput: true,
    ancestorHint,
  });
  const rows = suggestionRows(
    [
      row("popup", "Bangalore, Karnataka, India Mangalore, Karnataka, India Majestic, Bengaluru", "d-popup geoSuggestionsList", ""),
      row("city", "Bangalore, Karnataka, India", "geoSuggestionsList__locationName", "d-popup geoSuggestionsList oyo-row"),
      row("wrap", "Bangalore, Karnataka, India", "geoSuggestionsList__locationText", "d-popup geoSuggestionsList"),
      row("other", "Mangalore, Karnataka, India", "geoSuggestionsList__locationName", "d-popup geoSuggestionsList oyo-row"),
      row("area", "Majestic, Bengaluru", "geoSuggestionsList__locationName", "d-popup geoSuggestionsList oyo-row"),
      row("suffix", ", Karnataka, India", "geoSuggestionsList__locationName", "d-popup geoSuggestionsList oyo-row"),
    ],
    "Bangalore",
  );
  assert.ok(rows.some((item) => item.text === "Bangalore, Karnataka, India"));
  assert.equal(rows.some((item) => item.text.startsWith("Bangalore, Karnataka, India Mangalore")), false);
  assert.equal(pickSuggestion(rows.map((item) => item.text), "Bangalore"), rows.findIndex((item) => item.text === "Bangalore, Karnataka, India"));
  assert.equal(newSiteError("Where to?", "Where to? Please select a destination from the list"), "Please select a destination from the list");
  assert.equal(newSiteError("Please select a destination from the list", "Please select a destination from the list"), null);
});

test("autocomplete picks the typed city and search fields are recognized", () => {
  assert.equal(isSearchField({ name: "Where to?", role: "", type: "text" }), true);
  assert.equal(isSearchField({ name: "Email", type: "email" }), false);
  assert.equal(pickSuggestion(["Delhi", "Mumbai, Maharashtra", "Mumbai Airport"], "Mumbai"), 1);
  assert.equal(pickSuggestion(["Goa", "Bengaluru"], "Mumbai"), -1);
  assert.equal(
    pickSuggestion(["the count of monte cristo barnes", "The Count of Monte Cristo"], "The Count of Monte Cristo"),
    1,
  );
  assert.equal(pickSuggestion(["the count of monte cristo barnes"], "The Count of Monte Cristo"), -1);
  assert.equal(pickSuggestion(["atomic habits james clear"], "Atomic Habits"), 0);
  assert.equal(pickSuggestion(["atomic habits", "atomic habits james clear"], "Atomic Habits"), 0);
  const cartPage = "Shopping Cart Atomic Habits Qty 1 ₹339 Proceed to Checkout";
  const cartNote = alignCompletedNote(
    "The planner stopped.",
    cartPage,
    false,
    false,
    "Shopping Cart",
    "Atomic Habits",
    "results",
    { n: "193", noun: "titles found" },
    "cart",
    "https://www.bookswagon.com/cart",
  );
  assert.equal(cartNote.status, "completed");
  assert.equal(cartNote.notes, "Added Atomic Habits to the cart. The cart shows 1 item.");
  assert.equal(cartNote.notes.includes("not in the cart") || cartNote.notes.includes("listings, prices"), false);
  assert.equal(
    completionSupported({
      startUrl: "https://www.bookswagon.com/",
      endUrl: "https://www.bookswagon.com/cart",
      startTitle: "Books",
      endTitle: "Shopping Cart",
      startText: "Search for books",
      endText: cartPage,
      taskTitle: "Find and add Atomic Habits to the cart",
      successCriteria: "The cart contains Atomic Habits.",
    }),
    true,
  );
  assert.equal(
    foreignEdition("Atomic Habits: Chote Badlav, Asadharan Parinaam Product Details Language: Hindi Rs 339 Add To Cart", "Atomic Habits"),
    "Hindi",
  );
  assert.equal(foreignEdition("Atomic Habits Language: English Rs 1908 Add To Cart", "Atomic Habits"), null);
  assert.ok(
    resultPageIssues("Atomic Habits", ["32% OFFAtomic HabitsJames Clear4.8₹339₹499"], "193 titles found No Image Available").some((issue) =>
      /No Image Available/.test(issue.observation),
    ),
  );
  assert.equal(isAgentLimitation("Agent repetition during search interactions."), true);
  assert.equal(isAgentLimitation("The footer repeats the same links on every page."), false);
  const bareCart = "Shopping Cart The Midnight Library Matt Haig Rs 482 1 Proceed to Checkout";
  assert.equal(cartPageReady(bareCart, "https://www.bookswagon.com/cart"), true);
  const midnight = alignCompletedNote("stopped", bareCart, false, false, "Shopping Cart", "The Midnight Library", "results", null, "cart", "https://www.bookswagon.com/cart");
  assert.equal(midnight.status, "completed");
  assert.equal(midnight.notes, "Added The Midnight Library to the cart. The cart shows 1 item.");
  assert.equal(/not in the cart yet|listings, prices/.test(midnight.notes), false);
  assert.equal(foreignEdition("Atomic Habits: Chote Badlav, Asadharan Parinaam Add To Cart Rs 339 James Clear Penguin", "Atomic Habits"), null);
  assert.equal(
    foreignEdition("Add to cart", "Atomic Habits", {
      details: "Product Details\nLanguage: Hindi\nPublisher: Penguin",
    }),
    "Hindi",
  );
  assert.equal(foreignEdition("Atomic Habits by James Clear", "Atomic Habits", { title: "Atomic Habits", alts: ["अटॉमिक हैबिट्स"] }), "Hindi");
  assert.equal(productLoadError("We could not load this book. Please try again."), "We could not load this book");
  assert.equal(isAgentLimitation("The journey was stopped before adding the item to the cart due to navigation back to the homepage."), true);
  assert.equal(foreignEdition("Language English Hindi Tamil Telugu Select a language", "Atomic Habits"), null);
  const loading = { url: "https://www.bookswagon.com/search-books/the-midnight-library", screenshotId: "S5", imagesReady: false, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  const settled = { url: loading.url, screenshotId: "S6", imagesReady: true, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  const midnightIssues = resultPageIssues("The Midnight Library", [], "205 titles found No Image Available 0.0₹482");
  placeIssues([loading, settled], 0, midnightIssues);
  placeIssues([loading, settled], 1, midnightIssues);
  assert.equal(loading.resultIssues.some((issue) => /image/i.test(issue.title)), false);
  assert.ok(settled.resultIssues.some((issue) => /No Image Available/.test(issue.observation)));
  assert.equal(adjustedCoverSeverity({ title: "Homepage cards have no cover", observation: "Goodbye, Eri on the homepage shows “No Image Available”.", severity: 2 }), 2);
  assert.equal(cartAdvanced("Search results", "Added to cart successfully! Go to Cart"), true);
  assert.equal(
    specificResultNote("Added to cart successfully! Go to Cart", "Atomic Habits", "Atomic Habits", "product", null, "https://www.bookswagon.com/book/atomic-habits-james-clear/9789390085255"),
    "Opened the Atomic Habits product page.",
  );
  assert.equal(
    specificResultNote("Added to cart successfully! Go to Cart", "Atomic Habits", "Atomic Habits", "product", null, "https://www.bookswagon.com/book/atomic-habits-james-clear/9789390085255")?.includes("The cart shows"),
    false,
  );
  assert.equal(newSiteError("Results", "Welcome Back! Please enter your details to continue Phone number Continue with OTP"), null);
  assert.equal(isAgentLimitation("Agent repetition during search interactions."), true);
  assert.equal(isUnlistedNavigation("https://www.bookswagon.com/book/count-monte-cristo/9781435137660", ["https://www.bookswagon.com/search-books/the-count-of-monte-cristo"]), true);
  const stock = ["Out of Stock The Count of Monte Cristo ₹573", "Out of Stock The Count of Monte Cristo ₹482", "Out of Stock The Count of Monte Cristo ₹300", "Out of Stock The Count of Monte Cristo ₹210"];
  assert.ok(resultPageIssues("The Count of Monte Cristo", stock).some((issue) => issue.title.includes("out of stock")));
  assert.ok(resultPageIssues("The Count of Monte Cristo", ["No Image Available The Count of Monte Cristo hardcover Add to Cart ₹699"]).some((issue) => /No Image Available/.test(issue.observation)));
});

test("the Hindi Atomic Habits edition is caught from the title line and from a cover link", () => {
  const english = "26% OFFAtomic HabitsJames Clear4.9₹1908₹2579";
  const hindiText = "32% OFFAtomic HabitsJames Clear4.8₹339₹499";
  const hindiHref = "https://www.bookswagon.com/book/atomic-habits-james-clear/9789390085255";
  const tamilHref = "https://www.bookswagon.com/book/atomic-habits-tamil-james-clear/9789388241908";
  assert.equal(resultClickRejection("Atomic Habits", `${hindiText} Cover of Atomic Habits ${hindiHref}`, [english, hindiText]), null);
  assert.match(resultClickRejection("Atomic Habits", `Atomic Habits James Clear Cover of Atomic Habits ${tamilHref}`, [english, tamilHref]) || "", /another language/);
  assert.equal(
    foreignEdition("By James Clear Publisher Penguin Add To Cart ₹339", "Atomic Habits", {
      title: "Atomic Habits: Chote Badlav, Asadharan Parinaam",
      alts: ["Cover of Atomic Habits"],
    }),
    null,
  );
  assert.equal(
    foreignEdition("Add to cart", "Atomic Habits", {
      title: "Atomic Habits: Chote Badlav, Asadharan Parinaam",
      details: "Product Details\nLanguage: Hindi",
    }),
    "Hindi",
  );
  for (const title of [
    "Deep Work: Rules for Focused Success in a Distracted World",
    "Sapiens: A Brief History of Humankind",
    "The Psychology of Money: Timeless Lessons on Wealth, Greed, and Happiness",
    "Rich Dad Poor Dad: What the Rich Teach Their Kids About Money",
    "Ikigai: The Japanese Secret to a Long and Happy Life",
    "The Alchemist: A Fable About Following Your Dream",
    "Mindset: The New Psychology of Success",
  ]) {
    assert.equal(foreignSubtitle(title, title.split(":")[0].trim()), false);
    assert.equal(foreignEdition("Add to Cart", title.split(":")[0].trim(), { title }), null);
  }
  assert.equal(searchSubmitBlock(true, true), null);
  assert.match(searchSubmitBlock(true, false) || "", /place suggestion/);
  assert.match(
    directProductJump({ cartTask: true, sawResults: false, url: "https://www.bookswagon.com/book/atomic-habits-james-clear/9781847941831" }) || "",
    /Press Enter/,
  );
  assert.equal(directProductJump({ cartTask: true, sawResults: true, url: "https://www.bookswagon.com/book/atomic-habits-james-clear/9781847941831" }), null);
  assert.equal(userStepNote("press", "press").includes("“press”"), false);
  const early = Array.from({ length: 12 }, (_, index) => `link ${index} isbn 9789390085255 href`).join(" ");
  const gap = "x".repeat(3200);
  const embedded = `${early}${gap}{"iSBN13":"9789390085255","publisherName":"Manjul Publishing House Pvt Ltd","language":"Hindi","binding":"Paperback"}`;
  assert.equal(languageFromEmbedded(embedded, "9789390085255"), "Hindi");
  assert.equal(languageFromEmbedded(embedded, "9780735211292"), null);
  assert.equal(
    foreignEdition("Add To Cart ₹339", "Atomic Habits", { embeddedLanguage: "Hindi", title: "Atomic Habits: Chote Badlav, Asadharan Parinaam" }),
    "Hindi",
  );
  assert.equal(alignStepNote("Click on the standard English edition of Atomic Habits by James Clear to view its product details.", "Hindi", "Atomic Habits"), 'Opened the Hindi edition of “Atomic Habits”.');
  const homeZero = resultPageIssues("", ["Belonging: A Journey of Love Sonia Gandhi 0.0 ₹896", "The End of Everything M. John Harrison 0.0 ₹377"], "", "https://www.bookswagon.com/");
  const homeObservation = homeZero.find((issue) => /0\.0/.test(issue.observation))?.observation || "";
  assert.match(homeObservation, /Belonging: A Journey of Love/);
  assert.match(homeObservation, /The End of Everything/);
  assert.match(homeObservation, /homepage show 0\.0/);
  assert.doesNotMatch(homeObservation, /Sonia Gandhi|M\. John Harrison/);
  assert.equal(resultPageIssues("", [], "Belonging 0.0 ₹896 The End of Everything 0.0 ₹377", "https://www.bookswagon.com/").some((issue) => /0\.0/.test(issue.observation)), false);
  assert.equal(foreignEdition("James Clear Penguin", "Atomic Habits", { title: "Atomic Habits" }), null);
  const liveCart = "Shopping Cart Atomic Habits By James Clear ₹339 ₹499 You Save 32% 1 Move to Wishlist Subtotal ₹339 Delivery & Charges ₹39 Total Amount ₹378 Proceed to Checkout";
  assert.equal(
    specificResultNote(liveCart, "Shopping Cart", "Atomic Habits", "cart", null, "https://www.bookswagon.com/cart"),
    "Added Atomic Habits to the cart. The cart shows 1 item.",
  );
  assert.equal(
    specificResultNote("Shopping Cart Atomic Habits ₹339 Proceed to Checkout qty 1", "Shopping Cart", "Atomic Habits", "cart", null, "https://www.bookswagon.com/cart"),
    "Added Atomic Habits to the cart. The cart shows 1 item.",
  );
  assert.equal(wrongEditionNote("Atomic Habits", "another language"), "The cart has a different-language edition of “Atomic Habits”, not the edition in the query's language.");
  assert.equal(userStepNote("click", hindiText).includes("Do not press Search"), false);
  assert.match(userStepNote("click", hindiText), /^Skipped click on /);
  assert.equal(isInternalLimitNote("Dropped 1 persona(s) above the limit of 1."), true);
  assert.equal(isInternalLimitNote("Dropped 2 use case(s) whose persona was not kept."), true);
  assert.equal(isInternalLimitNote("The footer repeats the same links on every page."), false);
  assert.equal(isAgentLimitation("The search interaction required multiple steps due to form submission nuances."), true);
  assert.equal(isAgentLimitation("The footer repeats the same links on every page."), false);
  const repeated = dedupeFindings([
    { title: "A result has no product image", observation: "No Image Available" },
    { title: "A result has no product image", observation: "No Image Available" },
  ]);
  assert.equal(repeated.length, 1);
  assert.equal(identicalShot(Uint8Array.from([1, 2, 3]), Uint8Array.from([1, 2, 3])), true);
  assert.equal(identicalShot(Uint8Array.from([1, 2, 3]), Uint8Array.from([1, 2, 4])), false);
  const named = resultPageIssues("Atomic Habits", [
    "Atomic Habits James Clear 4.9 ₹1908 https://www.bookswagon.com/book/atomic-habits-james-clear/1",
    "Atomic Habits James Clear 4.7 ₹2153 https://www.bookswagon.com/book/atomic-habits-tamil-james-clear/2",
    "Atomic Habits James Clear ₹200 https://www.bookswagon.com/book/atomic-habits-telugutelugu-james-clear/3",
    "Atomic Habits (Malayalam) James Clear ₹120",
  ]);
  const language = named.find((issue) => issue.title.includes("other-language"));
  assert.ok(language);
  assert.match(language.observation, /Malayalam/);
  assert.doesNotMatch(language.observation, /Tamil|Telugu/);
  assert.match(language.observation, /Cover pictures can show other scripts/);
  assert.equal(withLanguageTokens("atomic-habits-telugutelugu-james-clear").includes("Telugu"), true);
});

test("a Bookswagon cover GIF is the missing image, even when the alt is a normal title", () => {
  const liveSrc = "/_next/image?url=%2Fapi%2Fcover%2F910%2F9781847943910.jpg&w=384&q=75&dpl=48861595d8019ddf63a07ae8f4277c74adcdc485";
  const liveAlt = "Cover of Atomic Habits";
  assert.equal(upstreamImageUrl(liveSrc), "https://www.bookswagon.com/api/cover/910/9781847943910.jpg");
  assert.equal(coverPlaceholder(liveSrc, ""), false);
  assert.equal(/no image available/i.test(liveAlt), false);
  assert.equal(coverPlaceholder(liveSrc, "image/gif"), true);
  assert.equal(coverPlaceholder(liveSrc, "image/jpeg"), false);
  assert.equal(coverPlaceholder("/images/no-image.png", ""), true);
  assert.equal(coverPlaceholder("/covers/noimage.jpg", ""), true);
  const body = "193 titles found Atomic Habits 32% OFFAtomic HabitsJames Clear4.8₹339₹499 26% OFFAtomic HabitsJames Clear4.9₹1908₹2579";
  const cards = ["32% OFFAtomic HabitsJames Clear4.8₹339₹499", "26% OFFAtomic HabitsJames Clear4.9₹1908₹2579", liveAlt];
  assert.equal(/no image available/i.test(`${body}\n${cards.join("\n")}\n${liveAlt}`), false);
  const seen = visiblePageText(body, [liveAlt], [liveAlt]);
  const issues = resultPageIssues("Atomic Habits", cards, seen);
  assert.ok(issues.some((issue) => issue.title === "A result has no product image"));
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const loading = { url, screenshotId: "S5", imagesReady: false, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  const settled = { url, screenshotId: "S6", imagesReady: true, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  placeIssues([loading, settled], 1, issues);
  assert.ok(settled.resultIssues.some((issue) => /No Image Available/.test(issue.observation)));
});

test("settled Bookswagon cards report a cover placeholder that exists only as an image alt", () => {
  const body = "193 titles found Atomic Habits 32% OFFAtomic HabitsJames Clear4.8₹339₹499 26% OFFAtomic HabitsJames Clear4.9₹1908₹2579 മലയാളം 0.0₹199";
  const cards = [
    "32% OFFAtomic HabitsJames Clear4.8₹339₹499",
    "26% OFFAtomic HabitsJames Clear4.9₹1908₹2579",
    "Atomic Habits (EXP) James Clear 4.7₹450₹600",
    "Atomic Habits Malayalam edition 0.0₹199",
  ];
  const alts = ["Atomic Habits James Clear", "No Image Available", "Atomic Habits"];
  assert.equal(/no image available/i.test(body), false);
  assert.equal(cards.some((card) => /no image available/i.test(card)), false);
  const seen = visiblePageText(body, alts);
  const issues = resultPageIssues("Atomic Habits", cards, seen);
  assert.ok(issues.some((issue) => /No Image Available/.test(issue.observation)));
  assert.ok(issues.some((issue) => issue.observation.includes("shows 0.0")));
  const language = issues.find((issue) => issue.title.includes("other-language"));
  assert.ok(language);
  assert.match(language.observation, /Page text shows Malayalam/);
  assert.equal(/Detected:/.test(language.observation), false);
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const loading = { url, screenshotId: "S5", imagesReady: false, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  const settled = { url, screenshotId: "S6", imagesReady: true, resultIssues: [] as { title: string; observation: string; severity: number }[] };
  placeIssues([loading, settled], 0, issues);
  placeIssues([loading, settled], 1, issues);
  assert.equal(loading.resultIssues.some((issue) => /image/i.test(issue.title)), false);
  assert.ok(settled.resultIssues.some((issue) => /No Image Available/.test(issue.observation)));
});

test("a product page reloads once, and a failed load is a site finding rather than a homepage exit", () => {
  const book = "https://www.bookswagon.com/book/atomic-habits/9781847941831";
  const home = "https://www.bookswagon.com/";
  assert.equal(productPagePending(book, "grey"), true);
  assert.equal(productPagePending(book, "Atomic Habits Add to Cart ₹1908"), false);
  assert.equal(productPagePending(book, "Atomic Habits Out of Stock Notify Me ₹499"), false);
  assert.equal(productPagePending(book, "Product Details Language: English ₹339"), false);
  assert.equal(productPagePending(book, "₹339 paperback", "Atomic Habits"), false);
  assert.equal(productPagePending("https://www.oyorooms.com/16064-hotel", ""), false);
  assert.equal(productPagePending("https://www.oyorooms.com/product/16064-hotel", "Hotel ₹2000 Select room"), false);
  assert.equal(productShotDecision({ url: "https://www.oyorooms.com/product/16064-hotel", text: "grey", stillLoading: true, reloaded: false }), "capture");
  assert.equal(cartSurfaceReady("https://www.bookswagon.com/book/atomic-habits/1", "Added to cart successfully!", true), false);
  assert.equal(cartSurfaceReady("https://www.bookswagon.com/cart", "Shopping Cart Atomic Habits Rs 1908 1 Proceed to Checkout", false), true);
  assert.equal(
    cartStepUrl("https://www.bookswagon.com/book/atomic-habits/9781847941831", "https://www.bookswagon.com/cart", "Shopping Cart"),
    "https://www.bookswagon.com/book/atomic-habits/9781847941831",
  );
  assert.equal(isTransientLoadingLimitation("The search suggestion dropdown showed a loading spinner state briefly before results appeared."), true);
  assert.equal(isTransientLoadingLimitation("The footer repeats the same links on every page."), false);
  assert.equal(isTransientLoadingLimitation("The cart spinner never finished, so the item was not visible."), false);
  assert.equal(productPagePending(book, "We could not load this book"), false);
  assert.equal(productPagePending("https://www.bookswagon.com/search-books/atomic-habits", "grey"), false);
  assert.equal(productShotDecision({ url: book, text: "grey skeleton", stillLoading: false, reloaded: false }), "reload");
  assert.equal(productShotDecision({ url: book, text: "grey skeleton", stillLoading: true, reloaded: true }), "skip-skeleton");
  assert.equal(productShotDecision({ url: book, text: "We could not load this book", stillLoading: false, reloaded: false }), "reload");
  assert.equal(productShotDecision({ url: book, text: "We could not load this book", stillLoading: false, reloaded: true }), "capture-error");
  assert.equal(productShotDecision({ url: book, text: "Atomic Habits James Clear Add to Cart ₹1908", stillLoading: false, reloaded: false }), "capture");
  assert.equal(
    productFailureNote("Atomic Habits", "We could not load this book"),
    "The product page for “Atomic Habits” did not load (“We could not load this book”), and the item was not added to the cart.",
  );
  assert.equal(abandonsToHome({ cartTask: true, searched: true, cartDone: false, destination: home, startUrl: home }), true);
  assert.equal(abandonsToHome({ cartTask: true, searched: true, cartDone: false, destination: book, startUrl: home }), false);
  assert.equal(abandonsToHome({ cartTask: true, searched: true, cartDone: true, destination: home, startUrl: home }), false);
  assert.equal(abandonsToHome({ cartTask: true, searched: false, cartDone: false, destination: home, startUrl: home }), false);
  const prefix = `${"intro ".repeat(400)} Language: Tamil`;
  assert.equal(
    foreignEdition(prefix, "Atomic Habits", {
      title: "Atomic Habits: Chote Badlav, Asadharan Parinaam",
      details: "Product Details\nLanguage: Hindi\nAuthor: James Clear",
    }),
    "Hindi",
  );
  assert.equal(
    foreignEdition("Atomic Habits James Clear Penguin Random House Add to Cart", "Atomic Habits", {
      title: "Atomic Habits",
      details: "Product Details Language: English Publisher: Penguin",
    }),
    null,
  );
  assert.equal(
    foreignEdition("Add to Cart ₹339", "Atomic Habits", {
      title: "Atomic Habits",
      details: "Language English Hindi Tamil Telugu Malayalam",
    }),
    null,
  );
});

test("a loading-dropdown screenshot cannot support a finding that the list never opened", () => {
  assert.equal(
    findingContradictsScreenshot(
      { title: "Dropdown does not open", observation: "The suggestion dropdown did not appear after typing.", screenshot_id: "S5" },
      [{ id: "S5", label: "suggestions loading: Mumbai" }],
    ),
    true,
  );
  assert.equal(
    findingContradictsScreenshot(
      { title: "Search requires a chosen city", observation: "The page says to select a destination from the list.", screenshot_id: "S5" },
      [{ id: "S5", label: "suggestions loading: Mumbai" }],
    ),
    false,
  );
});

test("model retries stop at the run deadline and network failures count as transient", () => {
  assert.equal(retryWouldExceed(1_000, 5_000, 7_000), true);
  assert.equal(retryWouldExceed(1_000, 1_000, 10_000), false);
  assert.equal(retryWouldExceed(1_000, 30_000, undefined), false);
  assert.equal(isTransientFetchError(new TypeError("fetch failed")), true);
  assert.equal(isTransientFetchError(new Error("Gemini HTTP 400: bad schema")), false);
  const fallbacks = fallbackModelList("gemini-3.5-flash-lite", undefined);
  assert.ok(fallbacks.includes("gemini-3.5-flash"));
  assert.equal(fallbacks.includes("gemini-3.5-flash-lite"), false);
  assert.equal(fallbacks.includes("gemini-2.5-flash"), false);
  assert.deepEqual(fallbackModelList("gemini-3.5-flash-lite", "gemini-3.8-flash, gemini-3.8-flash"), ["gemini-3.8-flash"]);
});

test("a repeated action from the same page state is rejected", () => {
  const home = pageFingerprint({ url: "https://www.oyorooms.com/", title: "OYO", bodyText: "Where to?" });
  const errored = pageFingerprint({
    url: "https://www.oyorooms.com/",
    title: "OYO",
    bodyText: "Please select a destination from the list",
  });
  const key = actionKey({ type: "click", targetId: "e4", label: "Search" });
  assert.equal(repeatRejection([], key, home), null);
  const tried = [{ key, before: home, after: errored }];
  assert.match(repeatRejection(tried, key, errored) || "", /different control/);
  assert.equal(repeatRejection(tried, actionKey({ type: "type", targetId: "e9", text: "Bangalore", label: "Where to?" }), errored), null);
});

test("a menu label is not a book to search for", () => {
  assert.equal(isMenuLabel("Browse Fiction"), true);
  assert.equal(isMenuLabel("Fiction"), true);
  assert.equal(isMenuLabel("Bestsellers"), true);
  assert.equal(isMenuLabel("Atomic Habits"), false);
  const shaped = "Find and add Browse Fiction to the cart";
  assert.equal(isMenuLabel("Browse Fiction"), true);
  assert.match(shaped, /Browse Fiction/);
});

test("a garbled result card keeps one title and drops the author and cover text", () => {
  const messy = "Stranger Than Fiction Lewis Browne Stranger Than Fiction Cover of Stra, Stranger Than Fiction Lewis Browne Stranger Than Fiction Cover of Stra and Stranger Than Fiction Lewis Browne Stranger Than Fiction Cover of Stra 0.0 ₹2993";
  assert.equal(bookTitleFromCard(messy), "Stranger Than Fiction");
  const issues = resultPageIssues(
    "Browse Fiction",
    [messy, "Stranger Than Fiction Lewis Browne 0.0 ₹2319", "Stranger Than Fiction Lewis Browne 0.0 ₹2687"],
    "",
    "https://www.bookswagon.com/search-books/Browse-Fiction",
  );
  const rating = issues.find((issue) => issue.title.includes("0.0"));
  assert.equal(rating?.title, "Book cards show 0.0");
  assert.match(rating?.observation || "", /Stranger Than Fiction shows 0\.0/);
  assert.equal((rating?.observation || "").split("Stranger Than Fiction").length - 1, 1);
  assert.doesNotMatch(rating?.observation || "", /Lewis|Cover of/);
});

test("a silent query change is a finding when the site searched for something else", () => {
  const change = changedSearch(
    "Browse Fiction",
    'Explore Results For "Browne Fiction" Showing results for browne fiction instead of "Browse Fiction"',
  );
  assert.deepEqual(change, { from: "Browse Fiction", to: "browne fiction" });
  assert.equal(changedSearch("Atomic Habits", "Showing results for Atomic Habits"), null);
});

test("a success toast followed by an empty cart is a site problem", () => {
  assert.equal(cartSignal("Added to cart successfully! Add To Cart"), "toast");
  assert.equal(cartSignal("Go to Cart cart badge 1"), "confirmed");
  assert.equal(cartIsEmpty("Your Cart is Empty Continue Shopping"), true);
  assert.equal(isAgentLimitation("Agent journey resulted in an empty cart despite clicking Add To Cart."), true);
  assert.equal(cleanStepNote("Submit the search for Browse Fiction as requested in the scenario."), "Submit the search for Browse Fiction.");
  assert.equal(unrelatedResult("Atomic Habits", "Self-Editing for Fiction Writers, Second Edition"), true);
  assert.equal(unrelatedResult("Atomic Habits", "Atomic Habits (Tamil)"), false);
});

test("a missing cover is recognized from the image bytes, not only the filename", () => {
  const src = "https://www.bookswagon.com/api/cover/1/9780000000000.jpg";
  assert.equal(coverPlaceholder(src, "image/jpeg", src, { magic: "GIF89a", length: 1200 }), true);
  assert.equal(coverPlaceholder(src, "image/jpeg", src, { length: 81994 }), true);
  assert.equal(coverPlaceholder(src, "image/jpeg", src, { magic: "\xff\xd8\xff", length: 40000 }), false);
});

test("glued result cards keep each title and drop the author", () => {
  const cards = [
    "Atomic Habits (EXP)James Clear0.0₹2993",
    "Atomic HabitsClear, James0.0₹2319",
    "The Atomic Habits WorkbookJames Clear0.0₹2687",
    "Atomic Habits (Punjabi)Harjot Singh0.0₹2100",
  ];
  const issues = resultPageIssues("Atomic Habits", cards, "", "https://www.bookswagon.com/search-books/atomic-habits");
  const rating = issues.find((issue) => issue.title.includes("0.0"));
  assert.equal(rating?.title, "Book cards show 0.0");
  assert.match(rating?.observation || "", /Atomic Habits \(EXP\), Atomic Habits, The Atomic Habits Workbook and Atomic Habits \(Punjabi\) show 0\.0/);
  assert.doesNotMatch(rating?.observation || "", /James|Harjot|Clear/);
});

test("result languages include the title, the link, and the ISBN payload", () => {
  const hindi = `{"iSBN13":"9789390085255","language":"Hindi"}`;
  const gujarati = `{"iSBN13":"9789355437001","language":"Gujarati"}`;
  const source = `${hindi}\n${gujarati}`;
  assert.equal(languageNearIsbn("", "9789390085255"), null);
  assert.equal(languageNearIsbn(source, "9789390085255"), "Hindi");
  assert.equal(languageNearIsbn(source, "9789355437001"), "Gujarati");
  const cards = [
    "Atomic Habits (Malayalam) 4.6 ₹300 [[/book/atomic-habits-malayalam-james-clear/9789391242664]]",
    "Atomic Habits (Punjabi) 0.0 ₹210 [[/book/atomic-habits-punjabi-james-clear/9789355436511]]",
    "Atomic Habits 4.8 ₹339 [[/book/atomic-habits-tamil-james-clear/9789388241908]]",
    "Atomic Habits 4.7 ₹320 [[/book/atomic-habits-telugutelugu-james-clear/9789390085545]]",
    `Atomic Habits 4.8 ₹339 [[/book/atomic-habits-james-clear/9789390085255 ${languageNearIsbn(source, "9789390085255")}]]`,
    `Atomic Habits 4.5 ₹280 [[/book/atomic-habits/9789355437001 ${languageNearIsbn(source, "9789355437001")}]]`,
  ];
  const issue = resultPageIssues("Atomic Habits", cards, "", "https://www.bookswagon.com/search-books/atomic-habits").find((item) => /other-language/.test(item.title));
  assert.match(issue?.observation || "", /Malayalam/);
  assert.match(issue?.observation || "", /Punjabi/);
  assert.doesNotMatch(issue?.observation || "", /Tamil|Telugu|Hindi|Gujarati/);
  assert.equal(cardNeedsLanguage(cards[4]), "9789390085255");
  assert.equal(foreignEdition("Add To Cart", "Atomic Habits", { title: "Atomic Habits: Chote Badlav, Asadharan Parinaam", embeddedLanguage: languageNearIsbn(source, "9789390085255") || "" }), "Hindi");
});

test("a missing related cover is not reported as the main product image", () => {
  const related = productCoverIssue({ mainMissing: false, relatedMissing: true, title: "Atomic Habits" });
  assert.equal(related?.title, "A related book has no cover");
  assert.match(related?.observation || "", /related-books/);
  assert.doesNotMatch(related?.observation || "", /main cover is missing|in place of the main cover/);
  const main = productCoverIssue({ mainMissing: true, relatedMissing: true, title: "Atomic Habits" });
  assert.equal(main?.title, "The product image is missing");
  assert.equal(reportSurface("https://www.bookswagon.com/book/atomic-habits/9789390085255", related?.observation || ""), "product page");
  assert.equal(reportSurface("https://www.bookswagon.com/search-books/atomic-habits", "A result card says No Image Available"), "results page");
});

test("a missing cover gets the cover recommendation, and a hidden language is not named", () => {
  assert.equal(issueRecommendation("A related book has no cover", "A card in the related-books row on the product page shows “No Image Available”."), MISSING_COVER_RECOMMENDATION);
  assert.match(issueRecommendation("Book cards show 0.0", "Same as Ever shows 0.0 next to the price."), /0\.0/);
  assert.match(issueRecommendation("Results include other-language editions", "Page text shows Tamil."), /other-language/);
  assert.doesNotMatch(issueRecommendation("A related book has no cover"), /other-language/);
  const hidden = resultPageIssues(
    "Atomic Habits",
    ["Atomic Habits 4.8 ₹339 [[/book/atomic-habits-james-clear/9780735211292]] {{Punjabi}}"],
    "",
    "https://www.bookswagon.com/search-books/atomic-habits",
  );
  assert.equal(hidden.some((issue) => /Punjabi/.test(issue.observation)), false);
  const normalized = normalizeModelFinding({
    title: "Missing Product Image in Cart",
    observation: "The cart line for Atomic Habits has no cover.",
    recommendation: "Ensure product cover images are properly loaded and displayed within the shopping cart view.",
  });
  assert.equal(normalized.title, "The product image is missing");
  assert.equal(normalized.recommendation, MISSING_COVER_RECOMMENDATION);
});

test("step notes describe what happened, and a search submit on an open results page is dropped", () => {
  assert.equal(
    stepNote("click", "Atomic Habits", "Opening the standard English edition of Atomic Habits (ISBN 9781847943910) to match the query language."),
    "Opened “Atomic Habits”.",
  );
  assert.equal(stepNote("click", "Add to Cart", "Add the English edition of Atomic Habits to the cart as per the task requirements."), "Clicked Add to Cart.");
  assert.equal(stepNote("click", "Go to Cart", "click Go to Cart"), "Clicked the cart control.");
  assert.equal(stepNote("click", "Go to Cart", "Opened the cart."), "Opened the cart.");
  assert.equal(stepNote("press", "Enter", "Submit search for Atomic Habits"), "Submitted the search for Atomic Habits.");
  assert.equal(stepNote("click", "Atomic Habits", "Opened the Hindi edition of “Atomic Habits”."), "Opened the Hindi edition of “Atomic Habits”.");
  assert.equal(redundantSearchStep("press", "Enter", "https://www.bookswagon.com/search-books/atomic-habits", "https://www.bookswagon.com/search-books/atomic-habits", true), true);
  assert.equal(redundantSearchStep("press", "Enter", "https://www.bookswagon.com/", "https://www.bookswagon.com/search-books/atomic-habits", false), false);
  assert.equal(sameResultsStep("https://www.bookswagon.com/search-books/atomic-habits", "https://www.bookswagon.com/search-books/atomic-habits", "press"), true);
  assert.equal(sameResultsStep("https://www.bookswagon.com/", "https://www.bookswagon.com/search-books/atomic-habits", "press"), false);
  assert.equal(
    stepNote("click", "31% OFFThe Psychology of MoneyMorgan Housel4.5₹275₹399", "Open it."),
    "Opened “The Psychology of Money”.",
  );
  assert.equal(
    stepNote("click", "29% OFFAtomic HabitsClear, James0.0₹922₹1299", "Open it."),
    "Opened “Atomic Habits”.",
  );
  const english = "Atomic Habits James Clear 4.9 ₹1908 [[/book/atomic-habits-james-clear/9780735211292]]";
  const hindi = "Atomic Habits James Clear 4.8 ₹339 [[/book/atomic-habits-james-clear/9789390085255]] {{Hindi}}";
  const bare = "Atomic Habits Clear, James 0.0 ₹922 No Image Available [[/book/atomic-habits-na/9781847943910]]";
  assert.match(resultPreference("Atomic Habits", hindi, [english, hindi, bare]) || "", /Atomic Habits.*edition that matches/);
  assert.match(resultPreference("Atomic Habits", hindi, [english, hindi, bare], 1) || "", /edition that matches/);
  assert.match(resultPreference("Atomic Habits", hindi, [english, hindi, bare], 2) || "", /edition that matches/);
  assert.equal(editionRedirect("Atomic Habits", hindi, [english, hindi, bare], 0), null);
  assert.match(editionRedirect("Atomic Habits", hindi, [english, hindi, bare], 1) || "", /9780735211292/);
  assert.doesNotMatch(editionRedirect("Atomic Habits", hindi, [english, hindi, bare], 1) || "", /9789390085255/);
  assert.match(resultPreference("Atomic Habits", bare, [english, bare]) || "", /no cover/);
  assert.equal(alignStepNote("Opened it.", "Hindi", "Atomic Habits", true), "Opened the Hindi edition of “Atomic Habits”, then went back to the results.");
});

test("the Atomic Habits results page does not name Punjabi from a hidden link", () => {
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const cards = [
    "Atomic Habits (EXP) James Clear 0.0 ₹1490 [[/book/atomic-habits-exp-james-clear/9780593189641 Cover of Atomic Habits (EXP)]]",
    "Atomic Habits James Clear 4.9 ₹1908 [[/book/atomic-habits-james-clear/9780735211292 Cover of Atomic Habits]]",
    "Atomic Habits James Clear 4.8 ₹339 [[/book/atomic-habits-james-clear/9789390085255 Cover of Atomic Habits]]",
    "Atomic Habits Clear, James 0.0 ₹922 No Image Available [[/book/atomic-habits-na/9781847943910 Cover of Atomic Habits]]",
    "Atomic Habits James Clear 4.7 ₹2153 [[/book/atomic-habits-tamil-james-clear/9789388241908 Cover of Atomic Habits]]",
    "The Atomic Habits Workbook James Clear 4.6 ₹450 [[/book/atomic-habits-workbook-james-clear/9781529981230 Cover of The Atomic Habits Workbook]]",
    "Atomic Habits [[/book/atomic-habits-malayalam-james-clear/9789391242664 Cover of Atomic Habits]]",
    "Atomic Habits [[/book/atomic-habits-telugutelugu-james-clear/9789390085545 Cover of Atomic Habits]]",
    "Atomic Habits [[/book/atomic-habits-punjabi-james-clear/9789355436511 Cover of Atomic Habits]]",
  ];
  const issue = resultPageIssues("Atomic Habits", cards, "", url).find((item) => /other-language/.test(item.title));
  assert.ok(issue);
  assert.doesNotMatch(issue?.observation || "", /Punjabi|Tamil|Malayalam|Telugu/);
  assert.match(issue?.observation || "", /Cover pictures can show other scripts that are not named here/);
  const script = resultPageIssues("Atomic Habits", ["Atomic Habits அட்டோமிக் 4.8 ₹339"], "", url);
  assert.match(script.find((item) => /other-language/.test(item.title))?.observation || "", /Tamil/);
});

test("homepage placeholder covers name the books", () => {
  const home = "https://www.bookswagon.com/";
  const cards = [
    "Goodbye, Eri Tatsuki Fujimoto 5.0 ₹859 No Image Available",
    "Malgudi Days R. K. Narayan 4.8 ₹204 No Image Available",
    "The Count of Monte Cristo Robin Buss 4.7 ₹573",
  ];
  const issue = resultPageIssues("", cards, "", home).find((item) => /no cover|No Image/i.test(`${item.title} ${item.observation}`));
  assert.equal(issue?.title, "Homepage cards have no cover");
  assert.match(issue?.observation || "", /Goodbye, Eri and Malgudi Days/);
  assert.doesNotMatch(issue?.observation || "", /Tatsuki|Fujimoto|Monte Cristo/);
});

test("cards below the screenshot are not named", () => {
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const exp = composeVisibleCard({
    heading: "Atomic Habits (EXP)",
    headingInView: true,
    rating: "0.0",
    ratingInView: true,
    price: "₹1490",
    priceInView: true,
    path: "/book/atomic-habits-exp-james-clear/9780593189641",
    alt: "Cover of Atomic Habits (EXP)",
  });
  const visibleZero = composeVisibleCard({
    heading: "Atomic Habits",
    headingInView: true,
    rating: "0.0",
    ratingInView: true,
    price: "₹922",
    priceInView: true,
    path: "/book/atomic-habits-na/9781847943910",
    alt: "Cover of Atomic Habits",
  });
  const workbook = composeVisibleCard({
    heading: "The Atomic Habits Workbook",
    headingInView: false,
    rating: "0.0",
    ratingInView: false,
    price: "₹450",
    priceInView: false,
    path: "/book/atomic-habits-workbook-james-clear/9781529981230",
    alt: "Cover of The Atomic Habits Workbook",
  });
  const punjabi = composeVisibleCard({
    heading: "Atomic Habits (Punjabi)",
    headingInView: false,
    rating: "0.0",
    ratingInView: false,
    price: "₹210",
    priceInView: false,
    path: "/book/atomic-habits-punjabi-james-clear/9789355436511",
    alt: "Cover of Atomic Habits (Punjabi)",
    titleAttr: "Atomic Habits (Punjabi)",
  });
  const malayalam = composeVisibleCard({
    heading: "Atomic Habits (Malayalam)",
    headingInView: false,
    rating: "4.6",
    ratingInView: false,
    price: "₹300",
    priceInView: false,
    path: "/book/atomic-habits-malayalam-james-clear/9789391242664",
    alt: "Cover of Atomic Habits (Malayalam)",
  });
  const issues = resultPageIssues("Atomic Habits", [exp, visibleZero, workbook, punjabi, malayalam], "", url);
  const zeroes = issues.find((issue) => /0\.0/.test(issue.title));
  const language = issues.find((issue) => /other-language/.test(issue.title));
  assert.match(zeroes?.observation || "", /Atomic Habits \(EXP\)/);
  assert.doesNotMatch(zeroes?.observation || "", /Workbook|Punjabi|Malayalam/);
  assert.match(language?.observation || "", /Cover pictures can show other scripts that are not named here/);
  assert.doesNotMatch(language?.observation || "", /Page text shows|Malayalam|Punjabi/);
});

test("a title keeps a comma that belongs to it", () => {
  assert.equal(bookTitleFromCard("Goodbye, Eri Tatsuki Fujimoto 5.0 ₹859"), "Goodbye, Eri");
  assert.equal(bookTitleFromCard("Goodbye, Eri 5.0 ₹859 [[/book/goodbye-eri-tatsuki-fujimoto/9781974738939 Goodbye, Eri Cover of Goodbye, Eri]]"), "Goodbye, Eri");
  assert.equal(bookTitleFromCard("Atomic Habits Clear, James 0.0 ₹922"), "Atomic Habits");
  assert.equal(bookTitleFromCard("Atomic HabitsClear, James0.0₹2319"), "Atomic Habits");
  const home = "https://www.bookswagon.com/";
  const issue = resultPageIssues(
    "",
    [
      "Goodbye, Eri 5.0 ₹859 No Image Available [[/book/goodbye-eri-tatsuki-fujimoto/9781974738939 Goodbye, Eri Cover of Goodbye, Eri]]",
      "Malgudi Days 4.8 ₹204 No Image Available",
    ],
    "",
    home,
  ).find((item) => item.title === "Homepage cards have no cover");
  assert.equal(issue?.observation, "Goodbye, Eri and Malgudi Days on the homepage show “No Image Available”.");
});

test("the red B placeholder is not a pale real cover", () => {
  const sample = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}-24x32.rgb`, import.meta.url)));
  assert.equal(placeholderIconSample(sample("placeholder")), true);
  assert.equal(placeholderIconSample(sample("pale-thinking-clearly")), false);
  assert.equal(placeholderIconSample(sample("pale-same-as-ever")), false);
  assert.equal(greyTextPlaceholderSample(sample("pale-thinking-clearly")), false);
  assert.equal(greyTextPlaceholderSample(sample("pale-same-as-ever")), false);
  assert.equal(coverSampleLooksMissing(sample("pale-thinking-clearly")), false);
  assert.equal(coverSampleLooksMissing(sample("pale-same-as-ever")), false);
  assert.equal(bookTitleFromCard("The Art of Thinking Clearly: Rolf Dobelli 4.8 ₹354"), "The Art of Thinking Clearly");
});

test("two cards that share notavailable.gif stay separate when one is clipped", () => {
  const src = "https://www.bookswagon.com/_next/image?url=https://images.bookswagon.com/productimages/mainimages/notavailable.gif&w=256&q=75";
  const pale = "https://www.bookswagon.com/_next/image?url=https://www.bookswagon.com/api/cover/999/9780062219695.jpg&w=256&q=75";
  const images = [
    { alt: "Cover of Malgudi Days", src, card: "/book/malgudi-days/9788185986173", shown: 147 },
    { alt: "Cover of Malgudi Days", src, card: "/book/malgudi-days/9788185986173", shown: 147 },
    { alt: "Cover of Goodbye, Eri", src, card: "/book/goodbye-eri-tatsuki-fujimoto/9781974738939", shown: 50 },
    { alt: "Cover of Some Title", src, card: "/book/some-title/9780000000001", shown: 80 },
    { alt: "Cover of The Art of Thinking Clearly", src: pale, card: "/book/the-art-of-thinking-clearly/9780062219695", shown: 140 },
  ];
  const kept = dedupeCoverImages([...images].sort((a, b) => b.shown - a.shown));
  const shared = kept.filter((img) => img.src === src);
  assert.deepEqual(shared.map((img) => img.alt), ["Cover of Malgudi Days", "Cover of Some Title", "Cover of Goodbye, Eri"]);
  assert.equal(kept.filter((img) => img.alt === "Cover of The Art of Thinking Clearly").length, 1);
  const home = "https://www.bookswagon.com/";
  const goodbye = composeVisibleCard({
    heading: "Goodbye, Eri",
    headingInView: true,
    rating: "5.0",
    ratingInView: true,
    price: "₹859",
    priceInView: true,
    path: "/book/goodbye-eri-tatsuki-fujimoto/9781974738939",
    alt: "Cover of Goodbye, Eri",
  });
  const malgudi = composeVisibleCard({
    heading: "Malgudi Days",
    headingInView: true,
    rating: "4.8",
    ratingInView: true,
    price: "₹204",
    priceInView: true,
    path: "/book/malgudi-days/9788185986173",
    alt: "Cover of Malgudi Days",
  });
  const paleCard = composeVisibleCard({
    heading: "The Art of Thinking Clearly",
    headingInView: true,
    rating: "4.8",
    ratingInView: true,
    price: "₹354",
    priceInView: true,
    path: "/book/the-art-of-thinking-clearly/9780062219695",
    alt: "Cover of The Art of Thinking Clearly",
  });
  const belowFold = composeVisibleCard({
    heading: "Some Title",
    headingInView: false,
    rating: "",
    ratingInView: false,
    price: "₹311",
    priceInView: false,
    path: "/book/some-title/9780000000001",
    alt: "Cover of Some Title",
  });
  const cards = applyPlaceholderCovers([goodbye, malgudi, paleCard, belowFold], [src], shared.map((img) => img.alt));
  const issue = resultPageIssues("", cards, "", home).find((item) => item.title === "Homepage cards have no cover");
  assert.match(issue?.observation || "", /Goodbye, Eri and Malgudi Days/);
  assert.doesNotMatch(issue?.observation || "", /Some Title|Thinking Clearly/);
});

test("a grey No Image wordmark on a partly clipped card is still named", () => {
  const width = 24;
  const height = 32;
  const grey = new Uint8Array(width * height * 3);
  grey.fill(232);
  for (const y of [12, 13, 14, 18, 19, 20]) {
    for (let x = 4; x < 20; x += 1) {
      const index = (y * width + x) * 3;
      grey[index] = 118;
      grey[index + 1] = 118;
      grey[index + 2] = 118;
    }
  }
  assert.equal(greyTextPlaceholderSample(grey), true);
  assert.equal(placeholderIconSample(grey), false);
  assert.equal(coverSampleLooksMissing(grey), true);
  const home = "https://www.bookswagon.com/";
  const clipped = composeVisibleCard({
    heading: "Goodbye, Eri",
    headingInView: true,
    rating: "5.0",
    ratingInView: true,
    price: "₹859",
    priceInView: true,
    path: "/book/goodbye-eri-tatsuki-fujimoto/9781974738939",
    alt: "Cover of Goodbye, Eri",
  });
  const cards = applyPlaceholderCovers(
    [clipped, "Malgudi Days R. K. Narayan 4.8 ₹204 No Image Available [[/book/malgudi-days/9788185986173 Cover of Malgudi Days]]"],
    [],
    ["Cover of Goodbye, Eri"],
  );
  const belowFold = "[[/book/some-title/9780000000001 Cover of Some Title]]";
  const issue = resultPageIssues("", [...cards, `${belowFold} No Image Available`], "", home).find((item) => item.title === "Homepage cards have no cover");
  assert.match(issue?.observation || "", /Goodbye, Eri and Malgudi Days/);
  assert.doesNotMatch(issue?.observation || "", /Some Title/);
});

test("a missing cover names the coverless card, not the first card with the same title", () => {
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const cards = applyPlaceholderCovers(
    [
      "Atomic Habits (EXP) James Clear 0.0 ₹1490 [[/book/atomic-habits-exp-james-clear/9780593189641 Cover of Atomic Habits (EXP)]]",
      "Atomic Habits James Clear 4.9 ₹1908 [[/book/atomic-habits-james-clear/9780735211292 Cover of Atomic Habits]]",
      "Atomic Habits Clear, James 0.0 ₹922 [[/book/atomic-habits-na/9781847943910 Cover of Atomic Habits]]",
    ],
    ["/_next/image?url=/api/cover/910/9781847943910.jpg"],
    ["Cover of Atomic Habits"],
  );
  const issue = resultPageIssues("Atomic Habits", cards, "", url).find((item) => /no product image|No Image/i.test(item.title));
  assert.match(issue?.observation || "", /“Atomic Habits”/);
  assert.doesNotMatch(issue?.observation || "", /EXP/);
  assert.match(issue?.observation || "", /still listed/);
  const below = resultPageIssues("Atomic Habits", ["[[/book/atomic-habits-na/9781847943910 Cover of Atomic Habits]] No Image Available"], "No Image Available", url);
  assert.doesNotMatch(below.find((item) => /No Image|no product image/i.test(item.title))?.observation || "", /still listed|EXP/);
});

test("a missing cover says the title is listed only when the title is in the shot", () => {
  const url = "https://www.bookswagon.com/search-books/the-psychology-of-money";
  const hidden = resultPageIssues(
    "The Psychology of Money",
    ["[[/book/psychology-money-morgan-housel/9789390166268 Cover of The Psychology of Money]] No Image Available"],
    "No Image Available",
    url,
  ).find((issue) => /no product image|No Image/i.test(issue.title));
  assert.doesNotMatch(hidden?.observation || "", /still listed/);
  const shown = resultPageIssues(
    "The Psychology of Money",
    ["The Psychology of Money Morgan Housel 4.5 ₹275 No Image Available [[/book/psychology-money-morgan-housel/9789390166268 Cover of The Psychology of Money]]"],
    "",
    url,
  ).find((issue) => /no product image|No Image/i.test(issue.title));
  assert.match(shown?.observation || "", /The Psychology of Money/);
  assert.match(shown?.observation || "", /still listed/);
});

test("duplicate homepage missing-cover findings become one severity-2 finding", () => {
  const merged = mergeHomepageCoverFindings([
    { title: "Homepage cards have no cover", observation: "A book card on the homepage shows “No Image Available”.", severity: 1, screenshot_id: "S1" },
    { title: "Homepage cards have no cover", observation: "Goodbye, Eri and Malgudi Days on the homepage show “No Image Available”.", severity: 1, screenshot_id: "S2" },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].severity, 2);
  assert.equal(merged[0].screenshot_id, "S2");
  assert.match(merged[0].observation, /Goodbye, Eri/);
  assert.match(merged[0].observation, /Malgudi Days/);
});

test("a results page names a language only from the painted title", () => {
  const url = "https://www.bookswagon.com/search-books/atomic-habits";
  const cards = [
    "Atomic Habits James Clear 4.9 ₹1908 [[/book/atomic-habits-james-clear/9780735211292 Cover of Atomic Habits]]",
    "Atomic Habits James Clear 4.8 ₹339 [[/book/atomic-habits-tamil-james-clear/9789388241908 Cover of Atomic Habits]]",
    "Atomic Habits 4.6 ₹300 [[/book/atomic-habits-malayalam-james-clear/9789391242664 Cover of Atomic Habits (Malayalam)]]",
    "Atomic Habits 4.7 ₹210 [[/book/atomic-habits-punjabi-james-clear/9789355436511 Cover of Atomic Habits (Punjabi)]]",
  ];
  const issue = resultPageIssues("Atomic Habits", cards, "", url).find((item) => /other-language/.test(item.title));
  assert.ok(issue);
  assert.doesNotMatch(issue?.observation || "", /Malayalam|Punjabi|Tamil/);
  assert.match(issue?.observation || "", /Cover pictures can show other scripts that are not named here/);
  assert.doesNotMatch(issue?.observation || "", /Page text shows/);
});

test("homepage landing cards pick up probed placeholder covers", () => {
  const home = "https://www.bookswagon.com/";
  const cards = applyPlaceholderCovers(
    [
      "Goodbye, Eri Tatsuki Fujimoto 5.0 ₹859 [[/book/goodbye-eri-tatsuki-fujimoto/9781974738939 Cover of Goodbye, Eri]]",
      "Malgudi Days R. K. Narayan 4.8 ₹204 [[/book/malgudi-days/9788185986173 Cover of Malgudi Days]]",
      "The Count of Monte Cristo Robin Buss 4.7 ₹573 [[/book/the-count-of-monte-cristo/9780140449266 Cover of The Count of Monte Cristo]]",
    ],
    [
      "/_next/image?url=/api/cover/939/9781974738939.jpg&w=384",
      "/_next/image?url=/api/cover/939/9788185986173.jpg&w=384",
    ],
  );
  const issue = resultPageIssues("", cards, "", home).find((item) => /no cover|No Image/i.test(`${item.title} ${item.observation}`));
  assert.equal(issue?.title, "Homepage cards have no cover");
  assert.match(issue?.observation || "", /Goodbye, Eri/);
  assert.match(issue?.observation || "", /Malgudi/);
  assert.doesNotMatch(issue?.observation || "", /Monte Cristo/);
  assert.equal(coverBytesLookPlaceholder({ contentType: "image/gif", length: 0 }), true);
  assert.equal(coverBytesLookPlaceholder({ length: 81994 }), true);
  assert.equal(coverBytesLookPlaceholder({ contentType: "image/webp", length: 47358 }), false);
});

test("a model missing-cover finding on the results page uses the measured wording", () => {
  const normalized = normalizeModelFinding({
    title: "The product image is missing",
    observation: "Several book cards on the search results page display a placeholder with 'No Image Available' instead of the actual cover art for 'The Psychology of Money'.",
    recommendation: "Use higher resolution images.",
    why_it_matters: "Aarav relies on cover art and visual cues to quickly verify he is selecting the correct book edition and format.",
  });
  assert.equal(normalized.title, "A result has no product image");
  assert.match(normalized.observation, /The Psychology of Money/);
  assert.match(normalized.observation, /No Image Available/);
  assert.equal(normalized.recommendation, MISSING_COVER_RECOMMENDATION);
  assert.doesNotMatch(normalized.why_it_matters || "", /relies on cover art/);
  assert.equal(unfinishedCartNote("The Psychology of Money", "no-button"), "The product page for “The Psychology of Money” did not show Add to Cart, so the book was not added.");
  assert.match(unfinishedCartNote("The Psychology of Money", "not-opened"), /was not added and the cart was not opened/);
  assert.equal(unsubmittedSearchNote("The Psychology of Money"), "The search for “The Psychology of Money” was not submitted, so no results were shown.");
});

test("persona evidence keeps the book title and drops a glued price", () => {
  assert.equal(
    cleanPersonaEvidence("Discount badges like '35% OFF Atomic Habits James Clear ₹649'"),
    "Discount badges like 'Atomic Habits'",
  );
  assert.equal(
    openedEditionNote("Atomic Habits", "Atomic Habits Hardback International Edition Ships within 10-12 days ₹1908"),
    "Opened “Atomic Habits” (International Edition, Hardback).",
  );
});

test("a 0.0 that is not on a visible card is not a finding", () => {
  const url = "https://www.bookswagon.com/search-books/the-psychology-of-money";
  const visible = ["The Psychology of Money Morgan Housel 4.5 ₹275", "The Psychology of Money Morgan Housel 4.3 ₹407"];
  const issues = resultPageIssues("The Psychology of Money", visible, "281 titles found 0.0 ₹100 below the fold", url);
  assert.equal(issues.some((issue) => /0\.0/.test(issue.observation)), false);
  const shown = resultPageIssues("The Psychology of Money", ["The Psychology of Money 0.0 ₹215"], "", url);
  assert.ok(shown.some((issue) => /shows 0\.0/.test(issue.observation)));
  const bengaliPath = resultPageIssues("The Psychology of Money", ["The Psychology of Money 4.1 ₹215 [[/book/the-psychology-of-money-bengali/9780000000000]]"], "", url);
  assert.doesNotMatch(bengaliPath.find((issue) => /other-language/.test(issue.title))?.observation || "", /Bengali/);
  assert.match(bengaliPath.find((issue) => /other-language/.test(issue.title))?.observation || "", /Cover pictures can show other scripts/);
  const bengaliTitle = resultPageIssues("The Psychology of Money", ["The Psychology of Money (Bengali) 4.1 ₹215"], "", url);
  assert.match(bengaliTitle.find((issue) => /other-language/.test(issue.title))?.observation || "", /Bengali/);
});

test("the journey submits a typed search after empty plans, and unread bodies stay capped", () => {
  assert.equal(shouldSubmitSearch({ shop: true, query: "Atomic Habits", sawResults: false, idlePlans: 2 }), true);
  assert.equal(shouldSubmitSearch({ shop: true, query: "Atomic Habits", sawResults: false, idlePlans: 1 }), false);
  assert.equal(shouldSubmitSearch({ shop: true, query: "Atomic Habits", sawResults: true, idlePlans: 4 }), false);
  assert.equal(payloadReadPlan(0, "text/html"), "skip");
  assert.equal(payloadReadPlan(0, "application/json"), "slice");
  assert.equal(payloadReadPlan(500_000, "application/json"), "skip");
});

test("cover probes and confirmation waits stay short", () => {
  assert.ok(ADD_CONFIRM_MS <= 3_000);
  assert.ok(COVER_BYTE_CAP <= 100_000);
  const src = "https://www.bookswagon.com/api/cover/1/9780000000000.jpg";
  assert.equal(coverProbePlan(src, "image/gif", 81994), "placeholder");
  assert.equal(coverProbePlan(src, "image/jpeg", 400_000), "real");
  assert.equal(coverProbePlan(src, "", 0), "peek");
  assert.equal(matchingShot([Uint8Array.from([1, 2]), Uint8Array.from([3, 4]), Uint8Array.from([1, 2])], Uint8Array.from([1, 2])), 0);
  assert.equal(isSectionHeading("BW Top Books"), true);
  assert.equal(isSectionHeading("Now Trending"), true);
  assert.equal(isSectionHeading("Atomic Habits"), false);
});

test("a guest-cart strength does not claim checkout the screenshot did not show", () => {
  const grounded = groundStrength(
    { title: "Guest Cart Access", detail: "Users can add items to the cart and proceed without being forced to log in immediately.", screenshot_id: "S6" },
    { url: "https://www.bookswagon.com/cart", label: "Go to Cart" },
  );
  assert.equal(grounded.detail, "A guest can add an item to the cart without logging in.");
  assert.equal(grounded.title, "Guest Cart Access");
  assert.doesNotMatch(grounded.detail, /proceed|checkout/i);
});

test("gemini schema for discovery is an object and has no $schema wrapper", () => {
  const schema = geminiResponseSchema(DiscoveryOutput);
  assert.ok(schema);
  assert.equal(schema.$schema, undefined);
  assert.equal(schema.type, "object");
  assert.ok(schema.properties);
});
