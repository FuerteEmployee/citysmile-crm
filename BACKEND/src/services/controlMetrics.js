const mongoose = require("mongoose");
const pkg = require("../../package.json");
const Staff = require("../models/Staff");
const Client = require("../models/Client");
const Contact = require("../models/Contact");
const Lead = require("../models/Lead");
const Task = require("../models/Task");
const Project = require("../models/Project");
const Invoice = require("../models/Invoice");
const Payment = require("../models/Payment");
const Expense = require("../models/Expense");
const Quotation = require("../models/Quotation");
const Estimate = require("../models/Estimate");
const Currency = require("../models/Currency");
const Item = require("../models/Item");
require("../models/Tax"); // Item.tax / tax2 are populated in the Items records

class ControlValidationError extends Error {}

// Amounts are in the company's own currency: its default in Setup > Finance >
// Currencies. (Tenant.settings.currency is never set anywhere, so it always
// held the schema's "USD" and made rupee amounts show as dollars.)
const FALLBACK_CURRENCY = "INR";
const resolveTenantCurrency = async (tenantId) => {
  const tid = new mongoose.Types.ObjectId(tenantId);
  const rows = await Currency.find({
    isdefault: true,
    $or: [{ tenant_id: tid }, { tenant_id: null }],
  })
    .select("name tenant_id")
    .lean();
  const own = rows.find((r) => r.tenant_id && String(r.tenant_id) === String(tid)) || rows[0];
  const code = String(own?.name || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code)) {
    return { code, source: own.tenant_id ? "company_default" : "server_default" };
  }
  return { code: FALLBACK_CURRENCY, source: "fallback" };
};
exports.resolveTenantCurrency = resolveTenantCurrency;

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Parse optional `from` / `to` query values into a validated Date range (or null). */
const parseDateRange = (fromRaw, toRaw) => {
  const hasFrom = fromRaw !== undefined && fromRaw !== "";
  const hasTo = toRaw !== undefined && toRaw !== "";
  if (!hasFrom && !hasTo) return null;

  const parseBound = (val, isEnd) => {
    const str = String(val).trim();
    const d = DATE_ONLY_RE.test(str)
      ? new Date(`${str}T${isEnd ? "23:59:59.999Z" : "00:00:00.000Z"}`)
      : new Date(str);
    if (Number.isNaN(d.getTime())) {
      throw new ControlValidationError(`Invalid date parameter: ${str}`);
    }
    return d;
  };

  const start = hasFrom ? parseBound(fromRaw, false) : null;
  const end = hasTo ? parseBound(toRaw, true) : null;
  if (start && end && start > end) {
    throw new ControlValidationError("'from' date cannot be after 'to' date");
  }
  return { start, end };
};

const dateMatch = (range) => {
  if (!range) return null;
  const cond = {};
  if (range.start) cond.$gte = range.start;
  if (range.end) cond.$lte = range.end;
  return cond;
};

// Safely convert numeric strings (e.g. Lead.lead_value) inside MongoDB aggregations.
const safeDouble = (expr) => ({
  $convert: { input: expr, to: "double", onError: 0, onNull: 0 },
});

const sumAmountStats = async (Model, match, amountField = "total") => {
  const [row] = await Model.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        amount: { $sum: safeDouble(`$${amountField}`) },
      },
    },
  ]);
  return {
    count: row?.count || 0,
    amount: Math.round(((row?.amount || 0) + Number.EPSILON) * 100) / 100,
  };
};

const buildTenantMatch = (tenantId, extra = {}) => ({
  tenant_id: new mongoose.Types.ObjectId(tenantId),
  ...extra,
});

const computeStaffMetrics = async (tid) => {
  const rows = await Staff.aggregate([
    { $match: { tenant_id: tid } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: [{ $ne: ["$active", false] }, 1, 0] } },
        admins: {
          $sum: {
            $cond: [{ $and: [{ $ne: ["$active", false] }, { $eq: ["$admin", true] }] }, 1, 0],
          },
        },
        hrms_only: {
          $sum: {
            $cond: [{ $and: [{ $ne: ["$active", false] }, { $eq: ["$is_hrms_staff", true] }] }, 1, 0],
          },
        },
      },
    },
  ]);
  return rows[0] ? { total: rows[0].total, active: rows[0].active, admins: rows[0].admins, hrms_only: rows[0].hrms_only } : { total: 0, active: 0, admins: 0, hrms_only: 0 };
};

const computeClientMetrics = async (tid, range) => {
  const clientIds = await Client.find({ tenant_id: tid }).distinct("_id");
  const periodCond = dateMatch(range);
  const [totalClients, activeClients, contactsTotal, newClients] = await Promise.all([
    Promise.resolve(clientIds.length),
    Client.countDocuments({ tenant_id: tid, active: { $ne: false } }),
    clientIds.length ? Contact.countDocuments({ userid: { $in: clientIds } }) : Promise.resolve(0),
    periodCond
      ? Client.countDocuments({ tenant_id: tid, datecreated: periodCond })
      : Promise.resolve(clientIds.length),
  ]);
  return { total: totalClients, active: activeClients, contacts_total: contactsTotal, new_in_period: newClients };
};

const computeLeadMetrics = async (tid, range) => {
  const [summaryRows, statusRows, periodStats] = await Promise.all([
    Lead.aggregate([
      { $match: { tenant_id: tid } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          converted: { $sum: { $cond: [{ $eq: ["$converted", true] }, 1, 0] } },
          junk: { $sum: { $cond: [{ $eq: ["$junk", true] }, 1, 0] } },
          lost: { $sum: { $cond: [{ $eq: ["$lost", true] }, 1, 0] } },
          total_value: { $sum: safeDouble("$lead_value") },
        },
      },
    ]),
    Lead.aggregate([
      { $match: { tenant_id: tid } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      {
        $lookup: {
          from: "leadstatuses",
          localField: "_id",
          foreignField: "_id",
          as: "st",
        },
      },
      { $unwind: { path: "$st", preserveNullAndEmptyArrays: true } },
      { $sort: { "st.statusorder": 1, count: -1 } },
      {
        $project: {
          _id: 0,
          status_id: "$_id",
          name: { $ifNull: ["$st.name", "Unassigned"] },
          color: { $ifNull: ["$st.color", "#64748b"] },
          count: 1,
        },
      },
    ]),
    range
      ? sumAmountStats(Lead, { tenant_id: tid, dateadded: dateMatch(range) }, "lead_value")
      : null,
  ]);

  const s = summaryRows[0] || { total: 0, converted: 0, junk: 0, lost: 0, total_value: 0 };
  const totalValue = Math.round(((s.total_value || 0) + Number.EPSILON) * 100) / 100;
  return {
    total: s.total,
    converted: s.converted,
    junk: s.junk,
    lost: s.lost,
    total_value: totalValue,
    new_in_period: periodStats ? periodStats.count : s.total,
    value_in_period: periodStats ? periodStats.amount : totalValue,
    by_status: statusRows,
  };
};

const computeTaskMetrics = async (tid, range, now) => {
  const periodCond = dateMatch(range);
  const [rows, createdInPeriod, completedInPeriod] = await Promise.all([
    Task.aggregate([
      { $match: { tenant_id: tid } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          not_started: { $sum: { $cond: [{ $eq: ["$status", 1] }, 1, 0] } },
          in_progress: { $sum: { $cond: [{ $eq: ["$status", 2] }, 1, 0] } },
          testing: { $sum: { $cond: [{ $eq: ["$status", 3] }, 1, 0] } },
          awaiting_feedback: { $sum: { $cond: [{ $eq: ["$status", 4] }, 1, 0] } },
          complete: { $sum: { $cond: [{ $eq: ["$status", 5] }, 1, 0] } },
          open: { $sum: { $cond: [{ $ne: ["$status", 5] }, 1, 0] } },
          overdue: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ["$status", 5] }, { $ne: ["$duedate", null] }, { $lt: ["$duedate", now] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    periodCond ? Task.countDocuments({ tenant_id: tid, dateadded: periodCond }) : Promise.resolve(null),
    periodCond ? Task.countDocuments({ tenant_id: tid, status: 5, datefinished: periodCond }) : Promise.resolve(null),
  ]);

  const r = rows[0] || {
    total: 0, not_started: 0, in_progress: 0, testing: 0, awaiting_feedback: 0, complete: 0, open: 0, overdue: 0,
  };
  return {
    total: r.total,
    open: r.open,
    overdue: r.overdue,
    created_in_period: createdInPeriod ?? r.total,
    completed_in_period: completedInPeriod ?? r.complete,
    by_status: {
      not_started: r.not_started,
      in_progress: r.in_progress,
      testing: r.testing,
      awaiting_feedback: r.awaiting_feedback,
      complete: r.complete,
    },
  };
};

const computeProjectMetrics = async (tid, now) => {
  const [row] = await Project.aggregate([
    { $match: { tenant_id: tid } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        not_started: { $sum: { $cond: [{ $eq: ["$status", 1] }, 1, 0] } },
        in_progress: { $sum: { $cond: [{ $eq: ["$status", 2] }, 1, 0] } },
        on_hold: { $sum: { $cond: [{ $eq: ["$status", 3] }, 1, 0] } },
        finished: { $sum: { $cond: [{ $eq: ["$status", 4] }, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $eq: ["$status", 5] }, 1, 0] } },
        active: { $sum: { $cond: [{ $in: ["$status", [1, 2]] }, 1, 0] } },
        overdue: {
          $sum: {
            $cond: [
              { $and: [{ $not: { $in: ["$status", [4, 5]] } }, { $ne: ["$deadline", null] }, { $lt: ["$deadline", now] }] },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  const r = row || { total: 0, not_started: 0, in_progress: 0, on_hold: 0, finished: 0, cancelled: 0, active: 0, overdue: 0 };
  return {
    total: r.total,
    active: r.active,
    overdue: r.overdue,
    by_status: {
      not_started: r.not_started,
      in_progress: r.in_progress,
      on_hold: r.on_hold,
      finished: r.finished,
      cancelled: r.cancelled,
    },
  };
};

// Items (products / services): how many, and how many per group.
const NO_GROUP = "__none";
const computeItemMetrics = async (tid) => {
  const rows = await Item.aggregate([
    { $match: { tenant_id: tid } },
    { $group: { _id: { $ifNull: ["$group", ""] }, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  const total = rows.reduce((a, r) => a + r.count, 0);
  return {
    total,
    by_group: rows.slice(0, 50).map((r) => {
      const name = String(r._id || "").trim();
      return { value: name || NO_GROUP, name: name || "No group", count: r.count };
    }),
  };
};

const computeFinanceMetrics = async (tid, range) => {
  const periodCond = dateMatch(range);
  const [
    invoiceRows,
    invoicePeriod,
    paymentTotal,
    paymentPeriod,
    expenseTotal,
    expensePeriod,
    quotationTotal,
    quotationAccepted,
    quotationPeriod,
    estimateTotal,
    estimateAccepted,
    estimatePeriod,
  ] = await Promise.all([
    Invoice.aggregate([
      { $match: { tenant_id: tid } },
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: safeDouble("$total") } } },
    ]),
    periodCond ? sumAmountStats(Invoice, { tenant_id: tid, date: periodCond }, "total") : Promise.resolve(null),
    sumAmountStats(Payment, { tenant_id: tid }, "amount"),
    periodCond ? sumAmountStats(Payment, { tenant_id: tid, date: periodCond }, "amount") : Promise.resolve(null),
    sumAmountStats(Expense, { tenant_id: tid }, "amount"),
    periodCond ? sumAmountStats(Expense, { tenant_id: tid, date: periodCond }, "amount") : Promise.resolve(null),
    sumAmountStats(Quotation, { tenant_id: tid }, "total"),
    Quotation.countDocuments({ tenant_id: tid, status: "accepted" }),
    periodCond ? sumAmountStats(Quotation, { tenant_id: tid, date: periodCond }, "total") : Promise.resolve(null),
    sumAmountStats(Estimate, { tenant_id: tid }, "total"),
    Estimate.countDocuments({ tenant_id: tid, status: "accepted" }),
    periodCond ? sumAmountStats(Estimate, { tenant_id: tid, date: periodCond }, "total") : Promise.resolve(null),
  ]);

  const byInvStatus = {};
  let totalCount = 0;
  let totalAmount = 0;
  for (const r of invoiceRows) {
    const amt = Math.round(((r.amount || 0) + Number.EPSILON) * 100) / 100;
    byInvStatus[r._id || "unknown"] = { count: r.count, amount: amt };
    totalCount += r.count;
    totalAmount += r.amount || 0;
  }
  totalAmount = Math.round((totalAmount + Number.EPSILON) * 100) / 100;

  return {
    invoices: {
      total_count: totalCount,
      total_amount: totalAmount,
      in_period_count: invoicePeriod ? invoicePeriod.count : totalCount,
      in_period_amount: invoicePeriod ? invoicePeriod.amount : totalAmount,
      paid_count: byInvStatus.paid?.count || 0,
      paid_amount: byInvStatus.paid?.amount || 0,
      unpaid_count: byInvStatus.unpaid?.count || 0,
      unpaid_amount: byInvStatus.unpaid?.amount || 0,
      partially_paid_count: byInvStatus.partially_paid?.count || 0,
      partially_paid_amount: byInvStatus.partially_paid?.amount || 0,
      overdue_count: byInvStatus.overdue?.count || 0,
      overdue_amount: byInvStatus.overdue?.amount || 0,
      by_status: byInvStatus,
    },
    payments: {
      total_count: paymentTotal.count,
      total_amount: paymentTotal.amount,
      in_period_count: paymentPeriod ? paymentPeriod.count : paymentTotal.count,
      in_period_amount: paymentPeriod ? paymentPeriod.amount : paymentTotal.amount,
    },
    expenses: {
      total_count: expenseTotal.count,
      total_amount: expenseTotal.amount,
      in_period_count: expensePeriod ? expensePeriod.count : expenseTotal.count,
      in_period_amount: expensePeriod ? expensePeriod.amount : expenseTotal.amount,
    },
    quotations: {
      total_count: quotationTotal.count,
      total_amount: quotationTotal.amount,
      accepted_count: quotationAccepted,
      in_period_count: quotationPeriod ? quotationPeriod.count : quotationTotal.count,
      in_period_amount: quotationPeriod ? quotationPeriod.amount : quotationTotal.amount,
    },
    estimates: {
      total_count: estimateTotal.count,
      total_amount: estimateTotal.amount,
      accepted_count: estimateAccepted,
      in_period_count: estimatePeriod ? estimatePeriod.count : estimateTotal.count,
      in_period_amount: estimatePeriod ? estimatePeriod.amount : estimateTotal.amount,
    },
  };
};

/**
 * Compute aggregated read-only metrics for a tenant on this server.
 * Hybrid date behavior: state metrics (staff, open tasks, active projects) stay overall,
 * while activity counters reflect the requested `from`/`to` period when provided.
 */
exports.getTenantMetrics = async (tenant, { from, to } = {}) => {
  const range = parseDateRange(from, to);
  const tid = new mongoose.Types.ObjectId(tenant._id);
  const now = new Date();

  const [staff, clients, leads, tasks, projects, finance, currency, items] = await Promise.all([
    computeStaffMetrics(tid),
    computeClientMetrics(tid, range),
    computeLeadMetrics(tid, range),
    computeTaskMetrics(tid, range, now),
    computeProjectMetrics(tid, now),
    computeFinanceMetrics(tid, range),
    resolveTenantCurrency(tid),
    computeItemMetrics(tid),
  ]);

  return {
    tenant: {
      _id: tenant._id,
      company_name: tenant.company_name,
      status: tenant.status,
      currency: currency.code,
      // Tells the Super Admin panel this currency is real (older servers sent "USD" blindly).
      currency_source: currency.source,
    },
    server: {
      version: pkg.version,
      uptime_seconds: Math.round(process.uptime()),
      server_time: now.toISOString(),
    },
    period: range
      ? { from: range.start ? range.start.toISOString() : null, to: range.end ? range.end.toISOString() : null }
      : null,
    staff,
    clients,
    leads,
    tasks,
    projects,
    finance,
    items,
  };
};

const MODULE_HANDLERS = {
  leads: {
    model: Lead,
    dateField: "dateadded",
    searchFields: ["name", "company", "email", "phonenumber"],
    select: "name title company email phonenumber status source assigned lead_value converted junk lost dateadded followup_date createdAt",
    populate: [
      { path: "status", select: "name color" },
      { path: "source", select: "name" },
      { path: "assigned", select: "firstname lastname email" },
    ],
    sort: { dateadded: -1, _id: -1 },
    parseStatus: (s) => (mongoose.isValidObjectId(s) ? new mongoose.Types.ObjectId(s) : s),
  },
  tasks: {
    model: Task,
    dateField: "dateadded",
    searchFields: ["name", "category", "description"],
    select: "name category priority status startdate duedate datefinished dateadded assignees inquiry_outcome",
    populate: [{ path: "assignees", select: "firstname lastname email" }],
    sort: { dateadded: -1, _id: -1 },
    parseStatus: (s) => {
      const n = Number(s);
      if (!Number.isInteger(n)) throw new ControlValidationError("Task status filter must be an integer (1-5)");
      return n;
    },
  },
  staff: {
    model: Staff,
    dateField: "datecreated",
    searchFields: ["firstname", "lastname", "email", "phonenumber"],
    // Never expose password, 2FA secrets, or permission overrides.
    select: "firstname lastname email phonenumber admin is_hrms_staff active departments role datecreated last_login",
    populate: [{ path: "role", select: "name" }],
    sort: { datecreated: -1, _id: -1 },
    customStatusFilter: (s) => {
      if (s === "active") return { active: { $ne: false } };
      if (s === "inactive") return { active: false };
      throw new ControlValidationError("Staff status filter must be 'active' or 'inactive'");
    },
  },
  clients: {
    model: Client,
    dateField: "datecreated",
    searchFields: ["company", "email", "phonenumber", "contact_person", "customer_reference"],
    select: "company email phonenumber contact_person gst_number city country active datecreated",
    populate: [{ path: "sales_person", select: "firstname lastname" }],
    sort: { datecreated: -1, _id: -1 },
    customStatusFilter: (s) => {
      if (s === "active") return { active: { $ne: false } };
      if (s === "inactive") return { active: false };
      throw new ControlValidationError("Client status filter must be 'active' or 'inactive'");
    },
  },
  invoices: {
    model: Invoice,
    dateField: "date",
    searchFields: ["number", "partyGroup"],
    select: "number client date duedate status subtotal total currency document_type createdAt",
    populate: [{ path: "client", select: "company email" }],
    sort: { date: -1, _id: -1 },
  },
  payments: {
    model: Payment,
    dateField: "date",
    searchFields: ["transactionid", "voucherNumber", "companyName", "paymentmode", "paymentmethod"],
    select: "invoice client amount paymentmode paymentmethod date transactionid voucherNumber companyName createdAt",
    populate: [
      { path: "invoice", select: "number total status" },
      { path: "client", select: "company" },
    ],
    sort: { date: -1, _id: -1 },
  },
  expenses: {
    model: Expense,
    dateField: "date",
    searchFields: ["expense_name", "category", "reference_no", "note"],
    select: "expense_name category amount tax tax2 reference_no billable date paymentmode createdAt",
    populate: [
      { path: "client", select: "company" },
      { path: "project", select: "name" },
    ],
    sort: { date: -1, _id: -1 },
  },
  quotations: {
    model: Quotation,
    dateField: "date",
    searchFields: ["number"],
    select: "number client date valid_till status subtotal total currency createdAt",
    populate: [{ path: "client", select: "company email" }],
    sort: { date: -1, _id: -1 },
  },
  estimates: {
    model: Estimate,
    dateField: "date",
    searchFields: ["number", "connectPerson", "salesPerson"],
    select: "number client date expirydate status subtotal total currency salesPerson createdAt",
    populate: [{ path: "client", select: "company email" }],
    sort: { date: -1, _id: -1 },
  },
  items: {
    model: Item,
    dateField: "createdAt",
    searchFields: ["name", "long_description", "group", "hsn_sac_code", "item_code"],
    select: "name long_description rate unit uom group hsn_sac_code hsn tax tax2 tax_inclusive item_code createdAt",
    populate: [
      { path: "tax", select: "name taxrate" },
      { path: "tax2", select: "name taxrate" },
    ],
    sort: { name: 1, _id: 1 },
    // "Status" for items = their group ("__none" = items without a group).
    customStatusFilter: (s) => (s === NO_GROUP ? { group: { $in: [null, ""] } } : { group: s }),
  },
  projects: {
    model: Project,
    dateField: "project_created",
    searchFields: ["name", "description"],
    select: "name status clientid start_date deadline project_cost progress project_created",
    populate: [
      { path: "clientid", select: "company" },
      { path: "team", select: "firstname lastname" },
    ],
    sort: { project_created: -1, _id: -1 },
    parseStatus: (s) => {
      const n = Number(s);
      if (!Number.isInteger(n)) throw new ControlValidationError("Project status filter must be an integer (1-5)");
      return n;
    },
  },
};

/** Read-only paginated records for a single module on this tenant. */
exports.getTenantRecords = async (tenant, { module: modName, page, limit, search, status, from, to } = {}) => {
  const key = String(modName || "").trim().toLowerCase();
  const cfg = MODULE_HANDLERS[key];
  if (!cfg) {
    throw new ControlValidationError(
      `Unsupported module '${modName || ""}'. Allowed: ${Object.keys(MODULE_HANDLERS).join(", ")}`
    );
  }

  const range = parseDateRange(from, to);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const limitNum = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
  const filter = buildTenantMatch(tenant._id);

  const periodCond = dateMatch(range);
  if (periodCond) filter[cfg.dateField] = periodCond;

  if (status !== undefined && String(status).trim() !== "") {
    const s = String(status).trim();
    if (cfg.customStatusFilter) {
      Object.assign(filter, cfg.customStatusFilter(s));
    } else if (cfg.parseStatus) {
      filter.status = cfg.parseStatus(s);
    } else {
      filter.status = s;
    }
  }

  if (search && String(search).trim() !== "") {
    const rx = new RegExp(escapeRegex(String(search).trim()), "i");
    filter.$or = cfg.searchFields.map((f) => ({ [f]: rx }));
  }

  let q = cfg.model.find(filter).select(cfg.select).sort(cfg.sort).skip((pageNum - 1) * limitNum).limit(limitNum);
  for (const pop of cfg.populate || []) q = q.populate(pop);

  const [total, rows, currency] = await Promise.all([
    cfg.model.countDocuments(filter),
    q.lean(),
    resolveTenantCurrency(tenant._id),
  ]);

  return {
    module: key,
    currency: currency.code,
    currency_source: currency.source,
    page: pageNum,
    limit: limitNum,
    total,
    total_pages: Math.ceil(total / limitNum) || 1,
    rows,
  };
};

exports.ControlValidationError = ControlValidationError;
exports.ALLOWED_MODULES = Object.keys(MODULE_HANDLERS);
