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
