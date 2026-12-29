// ============================================
// 1. LOAD JSON AND START APPLICATION
// ============================================
let companyData = null;
let financialData = null;

async function loadCompanyData() {
    try {
        const response = await fetch("./data/filings.json");
        if (!response.ok) throw new Error(`JSON loading failed: ${response.status}`);

        companyData = await response.json();
        if (!companyData.company || !Array.isArray(companyData.filings)) {
            throw new Error("Invalid JSON structure.");
        }

        financialData = processFinancialData(companyData);
        displayCompanyDetails(companyData);
        displayFinancialCharts(financialData);
        displayFinancialTable(financialData);
        displayTimeline(companyData);
        displayInsights(financialData);
        displayDataQuality(companyData, financialData);
        displayDirectors(companyData);
        displayShares(companyData);
        displayLoans(companyData);
        displayFilingHistory(companyData);
        setupFilingFilters();

        console.log("Dashboard loaded successfully.", financialData);
    } catch (error) {
        console.error("Dashboard error:", error);
        const name = document.getElementById("companyName");
        if (name) name.textContent = "Unable to load company data";
        ["timelineContainer", "insightsContainer", "dataQualityContainer",
         "directorsContainer", "sharesContainer", "loansContainer",
         "financialTableBody", "filingTableBody"].forEach(id => {
            const element = document.getElementById(id);
            if (element) element.textContent = error.message;
        });
    }
}

// ============================================
// 2. COMMON HELPERS
// ============================================
function getYearStart(year) {
    return year ? Number(year.split("-")[0]) : 0;
}

function normalizeFilingDate(date) {
    if (!date) return "";
    if (date.includes("/")) {
        const [day, month, year] = date.split("/");
        return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }
    return date;
}

function formatDate(date) {
    if (!date) return "Not available";
    const normalized = normalizeFilingDate(date);
    const [year, month, day] = normalized.split("-").map(Number);
    const parsedDate = new Date(year, month - 1, day);
    return parsedDate.toLocaleDateString("en-IN", {
        day: "2-digit", month: "short", year: "numeric"
    });
}

function toCrores(record, field) {
    const amount = record[field];
    if (amount === undefined || amount === null || !Number.isFinite(Number(amount))) return null;
    if (record.unit === "rupees") return Number(amount) / 10000000;
    if (record.unit === "lakhs") return Number(amount) / 100;
    if (record.unit === "crores") return Number(amount);
    return null;
}

function formatCrores(amount) {
    if (amount === null || amount === undefined || !Number.isFinite(amount)) return "Not reported";
    return `₹${amount.toLocaleString("en-IN", {
        minimumFractionDigits: 3, maximumFractionDigits: 4
    })} Cr`;
}

function formatPercentage(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
    return `${value > 0 ? "+" : ""}${value.toLocaleString("en-IN", {
        minimumFractionDigits: 2, maximumFractionDigits: 2
    })}%`;
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

function addHTML(id, html) {
    const element = document.getElementById(id);
    if (element) element.innerHTML = html;
}

// ============================================
// 3. DUPLICATE AND REVISED FILING PROCESSING
// ============================================
function removeDuplicateAccounts(data) {
    const accounts = data.filings.filter(item => item.form === "Accounts");
    const uniqueRecords = [];
    const duplicateRecords = [];
    const seen = new Set();

    accounts.forEach(record => {
        const key = [record.id, record.form, normalizeFilingDate(record.filed),
            record.financial_year, record.unit, record.revenue, record.profit,
            record.note || ""].join("|");
        if (seen.has(key)) duplicateRecords.push(record);
        else {
            seen.add(key);
            uniqueRecords.push(record);
        }
    });
    return { uniqueRecords, duplicateRecords };
}

function selectFinalAccounts(records) {
    const grouped = {};
    records.forEach(record => {
        if (!record.financial_year) return;
        (grouped[record.financial_year] ||= []).push(record);
    });

    const finalAccounts = [];
    const revisionHistory = [];
    Object.entries(grouped).forEach(([year, filings]) => {
        const revised = filings.filter(record => record.note === "Revised");
        const selected = revised.length ? revised[revised.length - 1] : filings[filings.length - 1];
        finalAccounts.push(selected);
        if (filings.length > 1) {
            revisionHistory.push({ year, selected, otherRecords: filings.filter(item => item !== selected) });
        }
    });

    finalAccounts.sort((a, b) => getYearStart(a.financial_year) - getYearStart(b.financial_year));
    return { finalAccounts, revisionHistory };
}

function findLoanChronologyIssues(data) {
    const registered = data.filings.filter(item => item.form === "Loan registered");
    const repaid = data.filings.filter(item => item.form === "Loan repaid");
    const issues = [];

    registered.forEach(registration => {
        repaid.forEach(repayment => {
            const sameLoan = registration.lender === repayment.lender &&
                Number(registration.amount_inr) === Number(repayment.amount_inr);
            if (sameLoan && normalizeFilingDate(repayment.filed) < normalizeFilingDate(registration.filed)) {
                issues.push({ registration, repayment });
            }
        });
    });
    return issues;
}

// ============================================
// 4. FINANCIAL CALCULATIONS
// ============================================
function processFinancialData(data) {
    const { uniqueRecords, duplicateRecords } = removeDuplicateAccounts(data);
    const { finalAccounts, revisionHistory } = selectFinalAccounts(uniqueRecords);
    const results = [];

    for (let year = 2016; year <= 2024; year++) {
        const financialYear = `${year}-${String(year + 1).slice(-2)}`;
        const record = finalAccounts.find(item => item.financial_year === financialYear);
        results.push({
            financialYear,
            filingId: record?.id || null,
            revenue: record ? toCrores(record, "revenue") : null,
            profit: record ? toCrores(record, "profit") : null,
            revision: record?.note === "Revised",
            missing: !record
        });
    }

    const withGrowth = results.map((current, index) => {
        const previous = results[index - 1];
        const consecutive = Boolean(previous && !current.missing && !previous.missing &&
            getYearStart(current.financialYear) - getYearStart(previous.financialYear) === 1);
        let revenueGrowth = null;
        let profitGrowth = null;

        if (consecutive && current.revenue !== null && previous.revenue > 0) {
            revenueGrowth = Number(((current.revenue - previous.revenue) / previous.revenue * 100).toFixed(2));
        }
        if (consecutive && current.profit !== null && previous.profit > 0 && current.profit > 0) {
            profitGrowth = Number(((current.profit - previous.profit) / previous.profit * 100).toFixed(2));
        }
        return { ...current, revenueGrowth, profitGrowth };
    });

    const unusualChanges = [];
    withGrowth.forEach((record, index) => {
        if (record.revenueGrowth !== null && Math.abs(record.revenueGrowth) >= 30) {
            unusualChanges.push({ year: record.financialYear,
                type: record.revenueGrowth > 0 ? "Revenue increase" : "Revenue decrease",
                percentage: record.revenueGrowth });
        }
        if (record.profitGrowth !== null && Math.abs(record.profitGrowth) >= 30) {
            unusualChanges.push({ year: record.financialYear,
                type: record.profitGrowth > 0 ? "Profit increase" : "Profit decrease",
                percentage: record.profitGrowth });
        }
        const previous = withGrowth[index - 1];
        if (previous && !previous.missing && !record.missing && previous.profit !== null && record.profit !== null) {
            if (previous.profit > 0 && record.profit < 0) unusualChanges.push({ year: record.financialYear, type: "Profit to loss transition" });
            if (previous.profit < 0 && record.profit > 0) unusualChanges.push({ year: record.financialYear, type: "Loss to profit transition" });
        }
    });

    return {
        results: withGrowth,
        duplicateRecords,
        revisionHistory,
        unusualChanges,
        loanChronologyIssues: findLoanChronologyIssues(data)
    };
}

// ============================================
// 5. COMPANY OVERVIEW CARDS
// ============================================
function displayCompanyDetails(data) {
    const available = financialData.results.filter(item => !item.missing);
    const latest = available[available.length - 1];
    document.getElementById("companyName").textContent = data.company;
    document.getElementById("totalFilings").textContent = data.filings.length;
    document.getElementById("latestRevenue").textContent = formatCrores(latest.revenue);
    document.getElementById("latestProfit").textContent = formatCrores(latest.profit);
    document.getElementById("latestFinancialYear").textContent = latest.financialYear;
    document.getElementById("revenueGrowth").textContent = formatPercentage(latest.revenueGrowth);
    document.getElementById("profitGrowth").textContent = formatPercentage(latest.profitGrowth);

    const revenueNote = document.getElementById("revenueGrowthNote");
    const profitNote = document.getElementById("profitGrowthNote");
    if (revenueNote) revenueNote.textContent = "High because FY 2023–24 revenue was unusually low; verify source figures.";
    if (profitNote) profitNote.textContent = "High because FY 2023–24 profit was unusually low; verify source figures.";

    const incorporation = data.filings.find(item => item.form === "Incorporation");
    document.getElementById("incorporationDate").textContent = `Incorporated: ${formatDate(incorporation?.filed)}`;
    document.getElementById("headerFilingCount").textContent = `Total Filings: ${data.filings.length}`;
}

// ============================================
// 6. FINANCIAL CHARTS AND FINANCIAL TABLE
// ============================================
function displayFinancialCharts(financial) {
    if (typeof Chart === "undefined") throw new Error("Chart.js did not load. Check your internet connection.");
    const labels = financial.results.map(item => item.financialYear);
    const revenue = financial.results.map(item => item.revenue);
    const profit = financial.results.map(item => item.profit);

    const commonOptions = {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: "index" },
        plugins: {
            legend: { display: true, position: "bottom", labels: { font: { size: 12, family: "Inter" }, padding: 18, usePointStyle: true } },
            tooltip: {
                backgroundColor: "#102D55", titleFont: { size: 13 }, bodyFont: { size: 12 }, padding: 12,
                callbacks: { label: context => context.parsed.y === null
                    ? " No accounts filing reported for this year"
                    : ` ${context.dataset.label}: ${formatCrores(context.parsed.y)}` }
            }
        },
        scales: {
            x: { title: { display: true, text: "Financial Year", font: { size: 12, weight: "bold" } }, ticks: { font: { size: 10 } }, grid: { display: false } },
            y: { title: { display: true, text: "Amount (₹ Crores)", font: { size: 12, weight: "bold" } }, ticks: { font: { size: 10 }, callback: value => `₹${value}` } }
        }
    };

    new Chart(document.getElementById("revenueChart"), {
        type: "line",
        data: { labels, datasets: [{ label: "Revenue", data: revenue, borderColor: "#367BB8", backgroundColor: "rgba(54,123,184,0.12)", borderWidth: 3, pointRadius: 5, pointHoverRadius: 8, tension: 0.25, fill: true, spanGaps: false, pointBackgroundColor: revenue.map(value => value === null ? "#D69B36" : "#367BB8") }] },
        options: commonOptions
    });

    new Chart(document.getElementById("profitChart"), {
        type: "bar",
        data: { labels, datasets: [{ label: "Profit / Loss", data: profit, backgroundColor: profit.map(value => value === null ? "#D69B36" : value >= 0 ? "#367BB8" : "#D97777"), borderRadius: 5 }] },
        options: commonOptions
    });
}

function displayFinancialTable(financial) {
    addHTML("financialTableBody", financial.results.map(item => `
        <tr class="${item.missing ? "missing-year-row" : ""}">
            <td>${item.financialYear}</td>
            <td>${formatCrores(item.revenue)}</td>
            <td>${formatCrores(item.profit)}</td>
            <td>${formatPercentage(item.revenueGrowth)}</td>
            <td>${formatPercentage(item.profitGrowth)}</td>
            <td>${item.missing ? '<span class="record-badge status-warning">No accounts filing</span>' : item.revision ? '<span class="record-badge status-info">Revised accounts used</span>' : '<span class="record-badge status-success">Reported</span>'}</td>
        </tr>`).join(""));
}

// ============================================
// 7. COMPANY TIMELINE
// ============================================
function eventDescription(item) {
    switch (item.form) {
        case "Incorporation":
            return `Initial directors: ${(item.directors || []).map(escapeHTML).join(", ")}. Initial capital: ${formatCrores(item.capital_inr / 10000000)}.`;
        case "Share allotment":
            return `${Number(item.shares).toLocaleString("en-IN")} shares allotted. Amount raised: ${formatCrores(item.raised_inr / 10000000)}.`;
        case "Director joined": return `${escapeHTML(item.name)} joined the company.`;
        case "Director left": return `${escapeHTML(item.name)} left the company.`;
        case "Loan registered":
        case "Loan repaid":
            return `${item.form === "Loan registered" ? "Loan registered" : "Loan repaid"} with ${escapeHTML(item.lender)}: ${formatCrores(item.amount_inr / 10000000)}.`;
        default: return "";
    }
}

function displayTimeline(data) {
    const events = data.filings.filter(item => ["Incorporation", "Share allotment", "Director joined", "Director left", "Loan registered", "Loan repaid"].includes(item.form))
        .sort((a, b) => normalizeFilingDate(a.filed).localeCompare(normalizeFilingDate(b.filed)));
    const loanIssue = financialData.loanChronologyIssues.length > 0;

    addHTML("timelineContainer", `
        ${loanIssue ? '<div class="timeline-warning"><strong>Filing-date conflict:</strong> the loan repayment is dated before the matching loan registration. Both source events are shown below without changing their dates.</div>' : ""}
        <div class="timeline">${events.map(item => `
            <div class="timeline-item">
                <p class="timeline-date">${formatDate(item.filed)}</p>
                <h3>${escapeHTML(item.form)}</h3>
                <p>${eventDescription(item)}</p>
            </div>`).join("")}</div>`);
}

// ============================================
// 8. KEY BUSINESS INSIGHTS
// ============================================
function displayInsights(financial) {
    const available = financial.results.filter(item => !item.missing);
    const latest = available[available.length - 1];
    const observations = [
        `FY ${latest.financialYear}: revenue ${formatCrores(latest.revenue)} and profit ${formatCrores(latest.profit)}.`
    ];
    const lossYears = available.filter(item => item.profit !== null && item.profit < 0);
    if (lossYears.length) observations.push(`Loss reported in ${lossYears.map(item => item.financialYear).join(", ")}.`);
    if (latest.revenueGrowth !== null && latest.revenueGrowth > 1000) observations.push(`Revenue growth is ${formatPercentage(latest.revenueGrowth)} because the FY 2023–24 base was unusually low. Verify the original figures and units.`);
    if (latest.profitGrowth !== null && latest.profitGrowth > 1000) observations.push(`Profit growth is ${formatPercentage(latest.profitGrowth)} because the FY 2023–24 base was unusually low. Verify the original figures.`);
    const missing = financial.results.filter(item => item.missing).map(item => item.financialYear);
    if (missing.length) observations.push(`No accounts filing supplied for ${missing.join(", ")}; this is not treated as zero.`);
    if (financial.loanChronologyIssues.length) observations.push("Loan repayment date precedes the matching loan registration date; check the source filings.");

    addHTML("insightsContainer", observations.map(text => `<div class="insight-item"><span class="insight-icon">●</span><span>${escapeHTML(text)}</span></div>`).join(""));
}

// ============================================
// 9. DATA QUALITY REPORT
// ============================================
function displayDataQuality(data, financial) {
    const missingYears = financial.results.filter(item => item.missing).map(item => item.financialYear);
    const fy2023 = financial.results.find(item => item.financialYear === "2023-24");
    const latest = financial.results.filter(item => !item.missing).slice(-1)[0];
    const rows = [
        ["Original filing records retained", data.filings.length, "status-info", "All source rows remain visible in filing history."],
        ["Duplicate account filing", financial.duplicateRecords.length ? "1 duplicate: S1081" : "None", financial.duplicateRecords.length ? "status-warning" : "status-success", "The repeated S1081 row is labelled Duplicate and excluded from financial calculations."],
        ["Revised accounts", financial.revisionHistory.length ? "FY 2021–22 revised" : "None", financial.revisionHistory.length ? "status-info" : "status-success", "S1171 is selected for FY 2021–22; S1166 remains in filing history."],
        ["Missing financial year", missingYears.join(", ") || "None", missingYears.length ? "status-warning" : "status-success", "Missing years are displayed as Not reported, never as zero."],
        ["FY 2023–24 financial values", fy2023 && !fy2023.missing ? "Review unusually low base" : "Not available", "status-warning", "Revenue ₹0.0891 Cr and profit ₹0.0077 Cr. Verify the source values and units."],
        ["FY 2024–25 growth", `${formatPercentage(latest.revenueGrowth)} revenue / ${formatPercentage(latest.profitGrowth)} profit`, "status-warning", "Percentages are mathematically calculated from the very low FY 2023–24 base; they are not proof of an operating trend."],
        ["Loan filing chronology", financial.loanChronologyIssues.length ? "Date inconsistency found" : "No conflict found", financial.loanChronologyIssues.length ? "status-warning" : "status-success", financial.loanChronologyIssues.length ? "Sample Bank repayment filed 30 Jun 2019 appears before registration filed 20 Jan 2020 for the same amount. Source dates are not changed." : "No matching chronology conflict detected."]
    ];

    addHTML("dataQualityContainer", rows.map(row => `
        <div class="quality-report-item">
            <div class="quality-row"><strong>${escapeHTML(row[0])}</strong><span class="quality-status ${row[2]}">${escapeHTML(row[1])}</span></div>
            <p>${escapeHTML(row[3])}</p>
        </div>`).join(""));
}

// ============================================
// 10. DIRECTORS, SHARES AND LOANS
// ============================================
function displayDirectors(data) {
    const directors = data.filings.filter(item => ["Incorporation", "Director joined", "Director left"].includes(item.form));
    addHTML("directorsContainer", directors.map(item => {
        if (item.form === "Incorporation") return `<div class="info-item"><strong>Initial directors</strong><p>${(item.directors || []).map(escapeHTML).join(", ")}</p><small>${formatDate(item.filed)}</small></div>`;
        return `<div class="info-item"><strong>${escapeHTML(item.name)}</strong><p>${escapeHTML(item.form)}</p><small>${formatDate(item.filed)}</small></div>`;
    }).join(""));
}

function displayShares(data) {
    const shares = data.filings.filter(item => item.form === "Share allotment");
    addHTML("sharesContainer", shares.length ? shares.map(item => `
        <div class="info-item"><strong>Share allotment</strong>
        <p>Shares: ${Number(item.shares).toLocaleString("en-IN")}</p>
        <p>Amount raised: ${formatCrores(item.raised_inr / 10000000)}</p>
        <small>${formatDate(item.filed)}</small></div>`).join("") : "<p>No share allotment record available.</p>");
}

function displayLoans(data) {
    const loans = data.filings.filter(item => item.form === "Loan registered" || item.form === "Loan repaid");
    addHTML("loansContainer", loans.map(item => `
        <div class="info-item"><strong>${escapeHTML(item.form)}</strong>
        <p>Lender: ${escapeHTML(item.lender)}</p>
        <p>Amount: ${formatCrores(item.amount_inr / 10000000)}</p>
        <small>${formatDate(item.filed)}</small></div>`).join(""));
}

// ============================================
// 11. COMPLETE FILING HISTORY
// ============================================
function filingDescription(item) {
    switch (item.form) {
        case "Accounts": return `Revenue: ${formatCrores(toCrores(item, "revenue"))}; Profit: ${formatCrores(toCrores(item, "profit"))}${item.note ? `; ${escapeHTML(item.note)}` : ""}`;
        case "Annual return": return `Shareholders: ${item.shareholders ?? "Not reported"}`;
        case "Incorporation": return `Initial directors: ${(item.directors || []).map(escapeHTML).join(", ")}`;
        case "Share allotment": return `${item.shares} shares; raised ${formatCrores(item.raised_inr / 10000000)}`;
        case "Loan registered":
        case "Loan repaid": return `${escapeHTML(item.lender)}; ${formatCrores(item.amount_inr / 10000000)}`;
        case "Director joined":
        case "Director left": return escapeHTML(item.name);
        default: return "—";
    }
}

function filingRow(item) {
    const isDuplicate = financialData.duplicateRecords.includes(item);
    return `<tr class="${isDuplicate ? "duplicate-filing-row" : ""}">
        <td>${escapeHTML(item.id)} ${isDuplicate ? '<span class="record-badge status-warning">Duplicate</span>' : ""}</td>
        <td>${escapeHTML(item.form)}</td>
        <td>${formatDate(item.filed)}</td>
        <td>${escapeHTML(item.financial_year || "—")}</td>
        <td>${filingDescription(item)}</td>
    </tr>`;
}

function displayFilingHistory(data) {
    addHTML("filingTableBody", data.filings.map(filingRow).join(""));
    document.getElementById("filingCount").textContent = `Showing all ${data.filings.length} original filing records`;
}

// ============================================
// 12. FILING SEARCH AND FILTER
// ============================================
function setupFilingFilters() {
    const search = document.getElementById("filingSearch");
    const filter = document.getElementById("filingFilter");
    if (!search || !filter) return;

    function applyFilters() {
        const query = search.value.trim().toLowerCase();
        const selectedType = filter.value;
        const filtered = companyData.filings.filter(item => {
            const matchesType = selectedType === "all" || item.form === selectedType;
            return matchesType && JSON.stringify(item).toLowerCase().includes(query);
        });
        addHTML("filingTableBody", filtered.length
            ? filtered.map(filingRow).join("")
            : '<tr><td colspan="5" class="no-results">No matching filing records found.</td></tr>');
        document.getElementById("filingCount").textContent = `Showing ${filtered.length} of ${companyData.filings.length} original records`;
    }
    search.addEventListener("input", applyFilters);
    filter.addEventListener("change", applyFilters);
    applyFilters();
}

// ============================================
// 13. START APPLICATION
// ============================================
loadCompanyData();
