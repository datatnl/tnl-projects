// A stand-in for Productive's API, for running the app locally without a real token.
// Every project, client and task here is made up. Start it with `npm run mock`, then run
// the app with PRODUCTIVE_API_BASE=http://127.0.0.1:4010/api/v2 and any PRODUCTIVE_API_TOKEN.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 4010);
const day = 86_400_000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString();
const ymd = (offset) => {
  const d = new Date(Date.now() + offset * day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Number fields: 434631 is Board order. */
const NUMBER_FIELDS = ["434631"];

const OPTIONS = {
  290673: [["514200", "Priority"], ["514201", "Active"], ["514202", "Regular"], ["514203", "Wait"], ["514930", "Sales"], ["514934", "Closed/Done"], ["515812", "Internal"]],
  292049: [["515567", "Needs Attention!"], ["515568", "WC/Holding"], ["515569", "Underway"], ["515570", "Completed"], ["557156", "Lost / Cancelled"]],
  292050: [["515571", "Not yet proposed"], ["515572", "Pending"], ["515573", "Funded"], ["516984", "Overflow"]],
  292165: [["515689", "Fixed"], ["515690", "Ongoing"]],
};

// [id, name, company id, type (1 internal, 2 client), last activity days ago, status, flag, funded, engagement]
const P = [
  ["101", "HARB - Server-side tracking rebuild", "c1", 2, 1, "514202", "515567", "515573", "515689"],
  ["102", "KEST - Monthly retainer", "c2", 2, 0, "514202", "515569", "515573", "515690"],
  ["103", "KEST - Consent audit", "c2", 2, 12, "514930", "515569", "515572", "515689"],
  ["104", "NORT - HubSpot lead reporting", "c3", 2, 6, "514203", "515567", "515573", "515689"],
  ["105", "MARL - GA4 audit", "c4", 2, 3, "514201", "515569", "515573", "515689"],
  ["106", "OSTL - Meta CAPI setup", "c5", 2, 44, "514203", "515568", "515573", "515689"],
  ["107", "BRIG - Consent monitoring", "c6", 2, 9, "514200", "515569", "515573", "515690"],
  ["108", "SALT - Discovery", "c7", 2, 2, "514930", "515567", "515571", "515689"],
  ["109", "PINN - Tracking proposal", "c8", 2, 12, "514930", "515569", "515572", "515689"],
  ["110", "REDG - Retainer", "c9", 2, 96, "514934", "515570", "515573", "515690"],
  ["111", "TILL - Shopify migration tracking", "c10", 2, 130, "514934", "515570", "515573", "515689"],
  ["112", "Internal Operations", "c0", 1, 4, "515812", "515569", "515573", "515690"],
  ["113", "HARB - WIP", "c1", 2, 5, null, null, null, null],
];
// MOCK_EXTRA=1 adds 21 more made-up projects, to see the screens at a realistic size (34 projects).
const EXTRA_COMPANIES = {};
if (process.env.MOCK_EXTRA) {
  const more = [
    ["Alder Street Bakery", "514201"], ["Corella Homes", "514202"], ["Wattle Legal", "514203"],
    ["Banksia Health", "514930"], ["Cobalt Freight", "514930"], ["Dune and Drift", "514930"], ["Ember Kitchens", "514930"],
    ["Fathom Diving", "514930"], ["Gully Brewing", "514930"], ["Halcyon Aged Care", "514930"], ["Ironbark Fencing", "514930"],
    ["Juniper Skin", "514930"], ["Kite and Key", "514930"], ["Lantern Education", "514930"],
    ["Mallee Motors", "514934"], ["Nectar Organics", "514934"], ["Opal Insurance", "514934"], ["Quoll Software", "514934"],
    ["Riverside Vets", "514934"], ["Spinifex Travel", "514934"], ["Tallow and Twine", "514934"],
  ];
  const jobs = ["GA4 audit", "Tracking setup", "Dashboard", "Consent review", "Retainer", "Discovery"];
  more.forEach(([name, status], i) => {
    const code = name.replace(/[^A-Za-z]/g, "").slice(0, 4).toUpperCase();
    EXTRA_COMPANIES[`x${i}`] = name;
    P.push([String(201 + i), `${code} - ${jobs[i % jobs.length]}`, `x${i}`, 2, (i * 7) % 90, status, i % 5 === 0 ? "515567" : "515569", "515573", "515689"]);
  });
}
const COMPANIES = { ...EXTRA_COMPANIES, c0: "Example Consultancy", c1: "Harbourline Hotels", c2: "Kestrel Outdoor", c3: "Northgate Dental", c4: "Marlow and Finch", c5: "Ostler Furniture", c6: "Brightwater Power", c7: "Saltbush Credit", c8: "Pinnacle Physio", c9: "Redgum Tours", c10: "Tilly and Co" };

const projects = new Map(
  P.map(([id, name, company, type, ago, status, flag, funded, engagement]) => {
    const cf = {};
    if (status) cf["290673"] = status;
    if (flag) cf["292049"] = flag;
    if (funded) cf["292050"] = funded;
    if (engagement) cf["292165"] = engagement;
    return [id, { id, name, company, type, last: iso(ago), cf }];
  }),
);

// [id, project id, title, due offset in days or null, status name, assignee first name]
const TASKS = [
  ["9001", "101", "Publish consent mode changes", -3, "In progress", "Sam"],
  ["9002", "101", "Check purchase totals against finance", 2, "To do", "Sam"],
  ["9003", "101", "Write handover notes", 9, "To do", ""],
  ["9004", "101", "Archive old tags", null, "To do", ""],
  ["9005", "102", "Monthly data quality report", 5, "To do", "Sam"],
  ["9006", "104", "Waiting on CRM admin access", -8, "Waiting", "Sam"],
  ["9007", "104", "Build lead source dashboard", 14, "To do", ""],
  ["9008", "105", "Send audit findings", -1, "In progress", "Sam"],
  ["9009", "106", "Map checkout events", -20, "In progress", ""],
];

const project = (p) => ({
  id: p.id,
  type: "projects",
  attributes: { name: p.name, project_number: p.id, project_type_id: p.type, last_activity_at: p.last, archived_at: null, custom_fields: p.cf },
  relationships: { company: { data: { type: "companies", id: p.company } } },
});
const company = (id) => ({ id, type: "companies", attributes: { name: COMPANIES[id] } });

// Closed tasks: [id, project id, title, hours ago it was closed]. Project 101 has more than the panel lists.
const DONE = [
  ["9101", "101", "Rebuild the purchase tag", 30],
  ["9102", "101", "Send the weekly numbers", 2],
  ["9103", "101", "Check consent defaults", 75],
  ...Array.from({ length: 12 }, (_, i) => [`91${10 + i}`, "101", `Older job ${i + 1}`, 200 + i * 24]),
  ["9130", "104", "Agree the lead fields", 50],
];
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

// Docs. The body is ProseMirror JSON sent as a string, as Productive sends it.
const t = (text, ...marks) => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const strong = { type: "strong" };
const para = (...content) => ({ type: "paragraph", content });
const head = (text, level = 2) => ({ type: "heading", attrs: { level }, content: [t(text)] });
const pm = (...content) => JSON.stringify({ type: "doc", content });
const PAGES = [
  {
    id: "7001",
    project: "101",
    title: "Status log",
    hours: 5,
    body: pm(
      para(t("Newest first. Do not rename this doc.")),
      head("Where it stands, 30 Dec 2026"),
      { type: "ul", content: [
        { type: "li", content: [para(t("Consent.", strong), t(" Live and tested. Waiting on the agency."))] },
        { type: "li", content: [para(t("Search change.", strong), t(" Early February. See "), t("the plan", { type: "link", attrs: { href: "https://example.com/plan" } }), t("."))] },
      ] },
      head("30 Dec 2026"),
      { type: "bullet_list", content: [{ type: "list_item", content: [para(t("Replied to the client on visits."))] }] },
      { type: "banner", attrs: { type: "info" }, content: [para(t("A note in a banner."))] },
      { type: "divider" },
      { type: "mystery_block", content: [para(t("Text inside a block type nobody has seen."))] },
      para(t("Bad link", { type: "link", attrs: { href: "javascript:alert(1)" } })),
    ),
  },
  { id: "7002", project: "101", title: "Email summary", hours: 6, body: pm(head("Consent audit"), { type: "ul", content: [{ type: "li", content: [para(t("Messages:", strong), t(" 50. Waiting on the agency."))] }] }) },
  { id: "7003", project: "101", title: "Status log", hours: 900, body: pm(para(t("An older doc with the same title."))) },
  { id: "7004", project: "101", title: "Kickoff notes", hours: 40, body: pm(para(t("Notes that mention the status log."))) },
  { id: "7005", project: "101", title: "Status log", hours: 1, parent: "7004", body: pm(para(t("A child page with the same title."))) },
  { id: "7006", project: "104", title: "email summary", hours: 3, body: "Plain text, not JSON.\nSecond line." },
];
const page = (p) => ({
  id: p.id,
  type: "pages",
  attributes: { title: p.title, body: p.body, edited_at: hoursAgo(p.hours), parent_page_id: p.parent ? Number(p.parent) : null },
  relationships: { parent_page: { data: p.parent ? { type: "pages", id: p.parent } : null } },
});


// Budgets for the Finance screen. Dates are set from today so the checks hold in any month.
// [id, name, company id, months back for the start, closed (months back, or null for open), price in dollars,
//  minutes worked, minutes budgeted, charge type option, invoices as [number, months back, day, amount text]]
const monthStart = (back, d = 1) => {
  const n = new Date();
  const m = new Date(n.getFullYear(), n.getMonth() - back, d);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}-${String(m.getDate()).padStart(2, "0")}`;
};
const BUDGETS = [
  ["9001", "HARB - Retainer", "c1", 0, null, 5940, 930, 1800, "699593", [["INV-2001", 0, 1, "5940.00"]]],
  ["9002", "KEST - Retainer", "c2", 0, null, 2160, 1020, 720, "699593", []],
  ["9003", "NORT - Retainer", "c3", 0, 0, 1900, 600, 600, "699593", []],
  ["9004", "NORT - Retainer", "c3", 1, 1, 1900, 420, 600, "699593", [["INV-1990", 1, 28, "950.00"], ["INV-1991", 1, 28, "950.00"]]],
  ["9005", "KEST - Retainer", "c2", 1, 1, 2160, 720, 720, "699593", [["INV-1992", 1, 28, "2,160.00"]]],
  ["9006", "MARL - Block hours 100", "c4", 3, null, 20000, 2295, 6000, "699594", [["INV-1950", 3, 23, "20000.00"]]],
  ["9007", "OSTL - Block 40", "c5", 0, null, 7600, 0, 2400, "699594", []],
  ["9008", "BRIG - Dashboard", "c6", 5, null, 7500, 3270, 2700, "699595", [["INV-1900", 4, 28, "7500.00"]]],
  ["9009", "SALT - Data layer", "c7", 2, null, 19750, 600, 3600, "699595", [["INV-1960", 2, 28, "9875.00"]]],
  ["9010", "PINN - Audit", "c8", 1, null, 1750, 0, 480, "699595", []],
  ["9011", "REDG - Implementation", "c9", 4, 1, 9880, 120, 3000, "699595", []],
  ["9012", "TILL - Loose hours", "c10", 2, null, 2200, 225, 600, null, []],
  ["9013", "Internal Budget", "c0", 6, null, 0, 7035, 600, null, []],
  // On the internal project (112), with a price and no charge type, as Productive holds the real one.
  ["9014", "Internal tooling", "c0", 0, null, 2200, 480, 600, null, [], "112"],
  ["9015", "TILL - Old loose hours", "c10", 5, null, 2200, 0, 600, null, [], "111"],
  // Closed, with no charge type. It holds the Productive invoice for half of the data layer job (9009).
  ["9016", "SALT - Data layer first half", "c7", 2, 2, 9875, 0, 0, null, [], "108"],
];

// Invoices in Productive. One is created when a charge is approved and marked sent once it is raised in Xero.
// [id, number ("" for a draft), subject, months back, day, dollars before GST, sent, budget id or null, company id, type (2 is a credit note)]
const INVOICES = [
  ["7101", "2026-41", "HARB - Retainer", 0, 1, 5940, true, "9001", "c1"],
  ["7102", "", "KEST - Retainer", 0, 2, 2160, false, "9002", "c2"],
  ["7103", "2026-38", "NORT - Retainer", 1, 28, 1900, true, "9004", "c3"],
  ["7104", "2026-39", "KEST - Retainer", 1, 28, 2160, true, "9005", "c2"],
  ["7105", "2026-30", "MARL - Block hours 100", 3, 23, 20000, true, "9006", "c4"],
  ["7106", "", "OSTL - Block 40", 0, 5, 7600, false, "9007", "c5"],
  ["7107", "INV-1900", "BRIG - Dashboard", 4, 28, 7500, true, "9008", "c6"],
  ["7108", "2026-33", "SALT - Data layer first half", 2, 28, 9875, true, "9016", "c7"],
  ["7109", "", "REDG - Implementation", 1, 28, 9880, false, "9011", "c9"],
  ["7110", "2026-37", "One-off workshop", 1, 15, 500, true, null, "c3"],
  ["7111", "CN-01", "A credit note", 0, 3, 500, true, null, "c3", 2],
];
const invoice = ([id, number, subject, back, day, amount, sent, , co, type], dollars) => ({
  id,
  type: "invoices",
  attributes: {
    number: number || null,
    subject,
    invoice_type: type || 1,
    invoiced_on: monthStart(back, day),
    finalized_on: number ? monthStart(back, day) : null,
    sent_on: sent ? monthStart(back, day) : null,
    amount: dollars ? amount : amount * 100,
    currency: "AUD",
  },
  relationships: { company: { data: { type: "companies", id: co } } },
});
const attribution = ([id, , , , , amount, , budgetId], dollars) => ({
  id: `a${id}`,
  type: "invoice_attributions",
  attributes: { amount: dollars ? amount : amount * 100 },
  relationships: { invoice: { data: { type: "invoices", id } }, budget: { data: { type: "deals", id: budgetId } } },
});
const budget = ([id, name, co, back, closed, price, worked, budgeted, type, invoices, proj], dollars) => {
  const cf = {};
  if (type) cf["435049"] = type;
  if (invoices.length) cf["435050"] = invoices.map(([n, b, d, amt]) => `${n}, ${monthStart(b, d)}, ${amt}`).join("; ");
  return {
    id,
    type: "deals",
    attributes: {
      name,
      budget: true,
      date: monthStart(back),
      end_date: type === "699593" ? monthStart(back - 1, 0) : null,
      closed_at: closed === null ? null : `${monthStart(closed, 20)}T09:00:00.000+11:00`,
      // Productive sends money as a whole number of cents. A token of "dollars" stands for one that sends dollars.
      budget_total: id === "9005" ? null : dollars ? price : price * 100,
      // What has been earned so far, which is not the price: nothing yet on the audit. One budget has only this figure.
      revenue: id === "9010" ? 0 : dollars ? price : price * 100,
      currency: "AUD",
      worked_time: worked,
      budgeted_time: budgeted,
      custom_fields: Object.keys(cf).length ? cf : null,
    },
    relationships: { company: { data: { type: "companies", id: co } }, project: { data: proj ? { type: "projects", id: proj } : null } },
  };
};
// Sales deals for the Deals screen.
// [id, title, company id, deal status id, value in dollars, days since last contact (null for never), next step]
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const DEAL_STATUSES = [
  ["687310", "Initial Discussions"], ["687311", "Real and Progressing"], ["687312", "Stalled/Waiting"], ["687313", "Won Deals"], ["687314", "Lost Deals"],
  ["712677", "Past Clients"], ["712678", "Marketing Agencies"], ["712680", "Non-marketing Agencies"], ["712675", "Tech Partnership Ideas"], ["712681", "Company Direct"],
  ["999999", "A stage nobody listed"],
];
const dealStatus = ([id, name]) => ({ id, type: "deal_statuses", attributes: { name } });
const SALES = [
  ["9201", "Harbourline Hotels - Second phase", "c1", "687310", 0, null, ""],
  ["9202", "Kestrel Outdoor - Consent audit", "c2", "687310", 4500, 3, "Send the proposal"],
  ["9203", "Northgate Dental - Dashboards", "c3", "687311", 12000, 20, "Chase the sign-off"],
  ["9204", "Marlow and Finch - Next 100 hours", "c4", "687313", 0, 40, ""],
  ["9205", "Ostler Furniture - Server-side tracking", "c5", "687314", 0, null, ""],
  ["9206", "Brightwater Power - Re-engage past client", "c6", "712677", 0, null, ""],
  ["9207", "Saltbush Credit - Re-engage past client", "c7", "712677", 0, 30, "Follow up in February"],
  ["9208", "Pinnacle Physio - Agency partnership", "c8", "712678", 0, 5, ""],
  ["9209", "Redgum Tours - Direct outreach", "c9", "712681", 0, null, ""],
  ["9210", "Tilly and Co - Something else", "c10", "999999", 0, 14, ""],
];
// Where each sales deal sits now. A move from the Deals screen changes it.
const dealStage = new Map(SALES.map((s) => [s[0], s[3]]));
const sale = ([id, name, co, first, value, days, next], dollars) => {
  const status = dealStage.get(id) ?? first;
  const cf = {};
  if (days !== null) cf["435069"] = daysAgo(days);
  if (next) cf["435070"] = next;
  return {
    id,
    type: "deals",
    attributes: {
      name,
      budget: false,
      revenue: dollars ? value : value * 100,
      currency: "AUD",
      custom_fields: Object.keys(cf).length ? cf : null,
      // One deal has a note as rich text, one as HTML, and the rest have none.
      document_message:
        id === "9203"
          ? pm(para(t("Outreach to a past client. Last invoice June 2025.")), para(t("Work we did", { type: "strong" })), { type: "bullet_list", content: [{ type: "list_item", content: [para(t("A dashboard, $4,250."))] }] })
          : id === "9207"
            ? "<p>Met at a <strong>conference</strong> &amp; swapped cards.</p><ul><li>Send the case study</li></ul><script>alert(1)</script>"
            : null,
    },
    relationships: { company: { data: { type: "companies", id: co } }, deal_status: { data: { type: "deal_statuses", id: status } } },
  };
};
const SALES_DEAL = { id: "9099", type: "deals", attributes: { name: "A sales deal", budget: false, revenue: 500000, custom_fields: null }, relationships: {} };

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/vnd.api+json" });
  res.end(JSON.stringify(body));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const path = url.pathname.replace(/^\/api\/v2/, "");
    const q = url.searchParams;
    if (!req.headers["x-auth-token"] || req.headers["x-auth-token"] === "bad") {
      return send(res, 401, { errors: [{ status: "401", title: "Unauthorized", detail: "Invalid token" }] });
    }
    const meta = { current_page: 1, total_pages: 1 };

    if (req.method === "GET" && path === "/projects") {
      const data = [...projects.values()].map(project);
      const included = q.get("include") === "company" ? Object.keys(COMPANIES).map(company) : [];
      return send(res, 200, { data, included, meta });
    }
    // Budgets. A token of "plain" refuses the newer filter name, "deaf" refuses the closed-budget filter.
    if (req.method === "GET" && path === "/deals") {
      const token = req.headers["x-auth-token"];
      const refuse = () => send(res, 400, { errors: [{ status: "400", title: "Invalid filter", detail: "unknown filter" }] });
      if (q.has("filter[type]") && token === "plain") return refuse();
      if (!q.has("filter[type]") && !q.has("filter[stage_type]")) return send(res, 200, { data: [SALES_DEAL], included: [], meta });
      // Type 1 is sales deals. One budget slips into the list, to check the app drops it.
      if ((q.get("filter[type]") || q.get("filter[stage_type]")) === "1") {
        const inc = q.get("include") || "";
        const included = [
          ...(inc.includes("company") ? Object.keys(COMPANIES).map(company) : []),
          ...(inc.includes("deal_status") ? DEAL_STATUSES.map(dealStatus) : []),
        ];
        return send(res, 200, { data: [...SALES.map((s) => sale(s, token === "dollars")), budget(BUDGETS[0], token === "dollars")], included, meta });
      }
      if (q.has("filter[budget_status]") && token === "deaf") return refuse();
      // Like a Productive whose plain list leaves closed budgets out.
      const wantClosed = q.get("filter[budget_status]") === "2";
      const rows = BUDGETS.filter((b) => (b[4] !== null) === wantClosed).map((b) => budget(b, token === "dollars"));
      // One sales deal slips through, marked as not a budget, to check the app drops it.
      const data = wantClosed ? rows : [...rows, SALES_DEAL];
      const inc = q.get("include") || "";
      const included = [
        ...(inc.includes("company") ? Object.keys(COMPANIES).map(company) : []),
        ...(inc.includes("project") ? [...projects.values()].map(project) : []),
      ];
      return send(res, 200, { data, included, meta });
    }
    // Invoices, and their links to budgets. A token of "deaf" stands for a Productive that will not list the links.
    if (req.method === "GET" && path === "/invoices") {
      const token = req.headers["x-auth-token"];
      const included = (q.get("include") || "").includes("company") ? Object.keys(COMPANIES).map(company) : [];
      return send(res, 200, { data: INVOICES.map((i) => invoice(i, token === "dollars")), included, meta });
    }
    if (req.method === "GET" && path === "/invoice_attributions") {
      const token = req.headers["x-auth-token"];
      if (token === "deaf") return send(res, 400, { errors: [{ status: "400", title: "Invalid", detail: "not listable" }] });
      return send(res, 200, { data: INVOICES.filter((i) => i[7]).map((i) => attribution(i, token === "dollars")), included: [], meta });
    }
    // One deal: read it, or move it to another stage. The stage can arrive as the deal_status_id
    // attribute or as a deal_status link. Tokens stand for a Productive that behaves differently:
    //   "plain"   refuses the attribute with a 400 and takes the link
    //   "deaf"    takes the attribute without moving the deal, takes the link, and refuses include on a single read,
    //             so the stage can only be found in the list of deals
    //   "dollars" takes either and never moves the deal
    // With any token, deal 9209 cannot go to Lost Deals, like a lost stage that needs a reason.
    // Like Productive, a single read names the deal's stage only when include=deal_status is asked for,
    // and the answer to a write never names it. Without it the link is a placeholder: { meta: { included: false } }.
    const oneDeal = /^\/deals\/(\d+)$/.exec(path);
    if (oneDeal) {
      const token = req.headers["x-auth-token"];
      const s = SALES.find((x) => x[0] === oneDeal[1]);
      const b = BUDGETS.find((x) => x[0] === oneDeal[1]);
      if (!s && !b) return send(res, 404, { errors: [{ status: "404", title: "Not found", detail: "no such deal" }] });
      const bare = (row) => {
        const out = sale(row, token === "dollars");
        out.relationships.deal_status = { meta: { included: false } };
        return out;
      };
      if (req.method === "GET") {
        const wantsStage = (q.get("include") || "").includes("deal_status");
        if (wantsStage && token === "deaf") return send(res, 400, { errors: [{ status: "400", title: "Invalid include", detail: "deal_status" }] });
        if (!s) return send(res, 200, { data: budget(b, token === "dollars") });
        return send(res, 200, { data: wantsStage ? sale(s, token === "dollars") : bare(s), included: wantsStage ? DEAL_STATUSES.map(dealStatus) : [] });
      }
      if (req.method === "PATCH") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const data = JSON.parse(raw || "{}")?.data || {};
        const flat = data.attributes?.deal_status_id;
        const linked = data.relationships?.deal_status?.data?.id;
        if (!s) return send(res, 422, { errors: [{ status: "422", title: "Deal status", detail: "a budget cannot take a sales stage" }] });
        if (flat !== undefined && token === "plain") {
          return send(res, 400, { errors: [{ status: "400", title: "Invalid attribute", detail: "deal_status_id" }] });
        }
        const to = String(flat ?? linked ?? "");
        const takes = token === "dollars" ? false : flat !== undefined ? token !== "deaf" : linked !== undefined;
        if (takes) {
          if (!DEAL_STATUSES.some(([id]) => id === to)) {
            return send(res, 422, { errors: [{ status: "422", title: "Deal status", detail: "must exist" }] });
          }
          if (oneDeal[1] === "9209" && to === "687314") {
            return send(res, 422, { errors: [{ status: "422", title: "Lost reason", detail: "can't be blank" }] });
          }
          dealStage.set(oneDeal[1], to);
        }
        return send(res, 200, { data: bare(s) });
      }
    }
    const one = /^\/projects\/(\d+)$/.exec(path);
    if (one && projects.has(one[1])) {
      const p = projects.get(one[1]);
      if (req.method === "GET") return send(res, 200, { data: project(p) });
      if (req.method === "PATCH") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const attrs = JSON.parse(raw || "{}")?.data?.attributes || {};
        // Like Productive: a number field must be sent as a number, not as text.
        if (attrs.custom_fields && NUMBER_FIELDS.some((f) => f in attrs.custom_fields && typeof attrs.custom_fields[f] !== "number")) {
          return send(res, 422, { errors: [{ status: "422", title: "Invalid custom field", detail: "value must be a number" }] });
        }
        // Like Productive: custom_fields is replaced as a whole, so a key left out is lost.
        if (attrs.custom_fields) p.cf = { ...attrs.custom_fields };
        p.last = new Date().toISOString();
        return send(res, 200, { data: project(p) });
      }
    }
    // A token of "plain" stands for a Productive that refuses the closed-date sort and the doc search.
    const plain = req.headers["x-auth-token"] === "plain";
    if (req.method === "GET" && path === "/tasks" && q.get("filter[status]") === "2") {
      const sort = q.get("sort") || "";
      if (plain && sort.includes("closed_at")) return send(res, 400, { errors: [{ status: "400", title: "Bad request", detail: "closed_at is not a sortable field" }] });
      let rows = DONE.filter((d) => d[1] === q.get("filter[project_id]"));
      // Without a sort the order is no use to anyone, as with a real list.
      rows = sort === "-closed_at" ? [...rows].sort((a, b) => a[3] - b[3]) : [...rows].reverse();
      rows = rows.slice(0, Number(q.get("page[size]") || 200));
      return send(res, 200, { data: rows.map(([id, , title, h]) => ({ id, type: "tasks", attributes: { title, closed: true, closed_at: hoursAgo(h) } })), meta });
    }
    if (req.method === "GET" && path === "/pages") {
      const query = q.get("filter[query]");
      // A token of "deaf" stands for a Productive whose search finds nothing.
      if (req.headers["x-auth-token"] === "deaf" && query !== null) return send(res, 200, { data: [], meta });
      if (plain && query !== null) return send(res, 400, { errors: [{ status: "400", title: "Bad request", detail: "query is not a filter" }] });
      let rows = PAGES.filter((p) => p.project === q.get("filter[project_id]"));
      if (query) rows = rows.filter((p) => query.toLowerCase().split(/\s+/).every((w) => p.title.toLowerCase().includes(w)));
      return send(res, 200, { data: rows.map(page), meta });
    }
    if (req.method === "GET" && path === "/tasks") {
      const pid = q.get("filter[project_id]");
      const rows = TASKS.filter((t) => t[1] === pid);
      const data = rows.map(([id, , title, due, , who]) => ({
        id,
        type: "tasks",
        attributes: { title, task_number: id, due_date: due === null ? null : ymd(due), closed: false },
        relationships: {
          workflow_status: { data: { type: "workflow_statuses", id: `w${id}` } },
          assignee: { data: who ? { type: "people", id: "p1" } : null },
        },
      }));
      const included = q.get("include")
        ? [...rows.map(([id, , , , status]) => ({ id: `w${id}`, type: "workflow_statuses", attributes: { name: status } })), { id: "p1", type: "people", attributes: { first_name: "Sam" } }]
        : [];
      return send(res, 200, { data, included, meta });
    }
    if (req.method === "GET" && path === "/custom_field_options") {
      const opts = OPTIONS[q.get("filter[custom_field_id]")] || [];
      const data = opts.map(([id, name], i) => ({ id, type: "custom_field_options", attributes: { name, position: i + 1, archived_at: null } }));
      return send(res, 200, { data, meta });
    }
    send(res, 404, { errors: [{ status: "404", title: "Not found" }] });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Mock Productive on http://127.0.0.1:${PORT}/api/v2`));
