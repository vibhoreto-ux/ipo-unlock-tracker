document.addEventListener('DOMContentLoaded', () => {
    function isValidRHPUrl(url) {
        if (!url) return false;
        const l = url.toLowerCase();
        if (l.includes('keyword/rhp-detail')) return false;
        return l.includes('.pdf') || l.includes('.zip') || l.includes('sebi.gov.in') || l.includes('bseindia.com') || l.includes('nseindia.com') || l.includes('chittorgarh');
    }
    // Elements
    const tableBody = document.getElementById('tableBody');
    const loading = document.getElementById('loading');
    const noData = document.getElementById('noData');
    const searchInput = document.getElementById('searchInput');
    const refreshBtn = document.getElementById('refreshBtn');

    const filterBtns = document.querySelectorAll('.filter-btn');
    const typeBtns = document.querySelectorAll('.type-filter-btn');
    const showAnchorBox = document.getElementById('showAnchor');
    const showPreIPOBox = document.getElementById('showPreIPO');

    // Stats Elements
    const lastUpdated = document.getElementById('lastUpdated');
    const countThisWeek = document.getElementById('countThisWeek');
    const countUpcoming = document.getElementById('countUpcoming');
    const countTotal = document.getElementById('countTotal');

    // State
    let allCompanies = [];
    let currentFilter = 'week'; // week, upcoming, all
    let currentType = 'all'; // all, Mainboard, SME

    // Sorting State
    let currentSort = { column: 'listing', direction: 'desc' }; // columns: listing, anchor30, anchor90, preipo

    // Initialize
    fetchData();

    // Event Listeners
    if (searchInput) {
        searchInput.addEventListener('input', renderTable);
    }

    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            if (!refreshBtn.disabled) {
                fetchData(true);
            }
        });
    }

    if (showAnchorBox) {
        showAnchorBox.addEventListener('change', renderTable);
    }

    if (showPreIPOBox) {
        showPreIPOBox.addEventListener('change', renderTable);
    }

    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            // Update active state
            filterBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            // Set filter
            currentFilter = btn.getAttribute('data-filter');
            renderTable();
        });
    });

    typeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            typeBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentType = btn.getAttribute('data-type');
            renderTable();
        });
    });

    // Headers for sorting
    const headers = document.querySelectorAll('#unlockTable th');
    // 1: Listing, 2: 30-Day, 3: 90-Day, 4: Pre-IPO

    if (headers.length >= 5) {
        setupSortHeader(headers[1], 'listing');
        setupSortHeader(headers[2], 'anchor30');
        setupSortHeader(headers[3], 'anchor90');
        setupSortHeader(headers[4], 'preipo');
    }

    function setupSortHeader(th, columnKey) {
        th.style.cursor = 'pointer';
        th.title = 'Click to sort';
        th.addEventListener('click', () => {
            if (currentSort.column === columnKey) {
                // Toggle direction
                currentSort.direction = currentSort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                currentSort.column = columnKey;
                currentSort.direction = 'asc'; // Default to asc for new column (earliest date first)
            }
            updateHeaderIcons();
            renderTable();
        });
    }

    function updateHeaderIcons() {
        headers.forEach((th, index) => {
            // Clear existing icons
            let text = th.innerText.replace(' ↑', '').replace(' ↓', '');
            th.innerText = text;

            // Map index to key
            let key = '';
            if (index === 1) key = 'listing';
            if (index === 2) key = 'anchor30';
            if (index === 3) key = 'anchor90';
            if (index === 4) key = 'preipo';

            if (key === currentSort.column) {
                th.innerText += currentSort.direction === 'asc' ? ' ↑' : ' ↓';
            }
        });
    }


    async function fetchData(forceRefresh = false) {
        try {
            if (forceRefresh) {
                loading.classList.remove('hidden');
                refreshBtn.disabled = true;
                refreshBtn.innerHTML = '<span class="icon spinner-icon">↻</span> Refreshing...';
            }

            const url = forceRefresh
                ? `/api/unlock-data?refresh=true&t=${Date.now()}`
                : `/api/unlock-data?t=${Date.now()}`;
            const response = await fetch(url);
            const result = await response.json();

            allCompanies = result.data || [];

            // Set last updated time
            if (result.lastRefreshed) {
                const date = new Date(result.lastRefreshed);
                lastUpdated.textContent = date.toLocaleString();
            }

            // Update Global Stats
            updateStats();

            loading.classList.add('hidden');

            // Reset refresh button
            if (forceRefresh) {
                refreshBtn.disabled = false;
                refreshBtn.innerHTML = '<span class="icon">↻</span> Refresh Data';
            }

            // Initial sort icon
            updateHeaderIcons();
            renderTable();

        } catch (error) {
            console.error('Error fetching data:', error);
            loading.innerHTML = '<p style="color: #ef4444">Failed to load data. Please try again.</p>';

            if (forceRefresh) {
                refreshBtn.disabled = false;
                refreshBtn.innerHTML = '<span class="icon">⚠</span> Retry';
            }
        }
    }

    // Silent data loader — fetches company data WITHOUT touching Tracker UI elements.
    // Used by tabs (Upcoming IPOs) that share allCompanies but have their own refresh UI.
    async function loadCompanyData(forceRefresh = false) {
        try {
            const url = forceRefresh 
                ? `/api/unlock-data?refresh=true&t=${Date.now()}` 
                : `/api/unlock-data?t=${Date.now()}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            allCompanies = result.data || [];
            if (result.lastRefreshed && lastUpdated) {
                lastUpdated.textContent = new Date(result.lastRefreshed).toLocaleString();
            }
            updateStats();
            return result;
            // Do NOT call renderTable() — Tracker tab is not active
        } catch (err) {
            console.error('[loadCompanyData] Failed:', err);
            throw err; // re-throw so .catch() in caller shows the error message
        }
    }

    function updateStats() {
        if (!countTotal) return;

        // Only count companies with 2025+ listing dates
        const cutoff = new Date('2025-01-01').getTime();
        const relevantCompanies = allCompanies.filter(c => {
            const d = c.allotmentDate?.adjusted || c.allotmentDate?.original;
            return d && new Date(d).getTime() >= cutoff;
        });
        countTotal.textContent = relevantCompanies.length;

        let thisWeekCount = 0;
        let upcomingCount = 0;

        const { start, end } = getThisWeekRange();
        const today = new Date();
        const next30 = new Date();
        next30.setDate(today.getDate() + 30);

        allCompanies.forEach(company => {
            // Collect all valid dates for this company
            const dates = [];
            if (company.anchor30) dates.push(new Date(company.anchor30.adjusted || company.anchor30.original));
            if (company.anchor90) dates.push(new Date(company.anchor90.adjusted || company.anchor90.original));
            if (company.preIPO) dates.push(new Date(company.preIPO.expiryDate || company.preIPO.originalDate));

            // Check if ANY date falls in This Week
            const hasThisWeek = dates.some(d => d >= start && d <= end);
            if (hasThisWeek) thisWeekCount++;

            // Upcoming Count logic
            upcomingCount += dates.filter(d => d >= today && d <= next30).length;
        });

        countThisWeek.textContent = thisWeekCount;
        countUpcoming.textContent = upcomingCount;
    }

    function renderTable() {
        tableBody.innerHTML = '';

        // 1. Get Filters
        const searchTerm = searchInput ? searchInput.value.toLowerCase() : '';
        const showAnchor = showAnchorBox ? showAnchorBox.checked : true;
        const showPreIPO = showPreIPOBox ? showPreIPOBox.checked : true;

        // 2. Filter Search & Type
        let filtered = allCompanies.filter(company => {
            // Search
            if (searchTerm && !company.companyName.toLowerCase().includes(searchTerm)) {
                return false;
            }
            // Type Filter
            if (currentType !== 'all') {
                if (currentType === 'BSE SME') {
                    if (company.issueType !== 'SME' || !(company.exchange || '').toUpperCase().includes('BSE')) return false;
                } else if (currentType === 'NSE SME') {
                    if (company.issueType !== 'SME' || !(company.exchange || '').toUpperCase().includes('NSE')) return false;
                } else {
                    if (company.issueType !== currentType) {
                        return false;
                    }
                }
            }
            return true;
        });

        // 3. Apply Date Filter (This Week / Next Week / This Month / Last Month / Upcoming)
        const { start: weekStart, end: weekEnd } = getThisWeekRange();
        const { start: nextWeekStart, end: nextWeekEnd } = getNextWeekRange();
        const { start: monthStart, end: monthEnd } = getThisMonthRange();
        const { start: lastMonthStart, end: lastMonthEnd } = getLastMonthRange();

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const next30 = new Date();
        next30.setDate(today.getDate() + 30);

        filtered = filtered.filter(company => {
            if (currentFilter === 'all') return true;

            const dates = [];
            if (showAnchor && company.anchor30) dates.push(new Date(company.anchor30.adjusted || company.anchor30.original));
            if (showAnchor && company.anchor90) dates.push(new Date(company.anchor90.adjusted || company.anchor90.original));
            if (showPreIPO && company.preIPO) dates.push(new Date(company.preIPO.expiryDate || company.preIPO.originalDate));

            if (currentFilter === 'week') {
                return dates.some(d => d >= weekStart && d <= weekEnd);
            }
            if (currentFilter === 'nextWeek' || currentFilter === 'next_week') {
                return dates.some(d => d >= nextWeekStart && d <= nextWeekEnd);
            }
            if (currentFilter === 'thisMonth') {
                return dates.some(d => d >= monthStart && d <= monthEnd);
            }
            if (currentFilter === 'lastMonth') {
                return dates.some(d => d >= lastMonthStart && d <= lastMonthEnd);
            }
            if (currentFilter === 'upcoming') {
                return dates.some(d => d >= today && d <= next30);
            }
            return true;
        });

        // 4. Sort Logic
        filtered.sort((a, b) => {
            let dateA, dateB;

            // Extract date based on currentSort.column
            if (currentSort.column === 'listing') {
                dateA = companyListingDate(a.allotmentDate);
                dateB = companyListingDate(b.allotmentDate);
            } else if (currentSort.column === 'anchor30') {
                dateA = getDateFromObj(a.anchor30);
                dateB = getDateFromObj(b.anchor30);
            } else if (currentSort.column === 'anchor90') {
                dateA = getDateFromObj(a.anchor90);
                dateB = getDateFromObj(b.anchor90);
            } else if (currentSort.column === 'preipo') {
                dateA = getDateFromObj(a.preIPO);
                dateB = getDateFromObj(b.preIPO);
            }

            // Direction
            if (currentSort.direction === 'asc') {
                return dateA - dateB;
            } else {
                return dateB - dateA;
            }
        });

        // Helper to get date regardless of structure
        function getDateFromObj(obj) {
            if (!obj) return currentSort.direction === 'asc' ? new Date(8640000000000000) : new Date(0);

            const s = obj.adjusted || obj.expiryDate || obj.original || obj.originalDate;
            return s ? new Date(s) : (currentSort.direction === 'asc' ? new Date(8640000000000000) : new Date(0));
        }

        // Helper specifically for fixing the nested Listing Date object
        function companyListingDate(obj) {
            if (!obj) return currentSort.direction === 'asc' ? new Date(8640000000000000) : new Date(0);
            const s = obj.adjusted || obj.original;
            return s ? new Date(s) : (currentSort.direction === 'asc' ? new Date(8640000000000000) : new Date(0));
        }


        // 5. Update Table Headers Visibility
        updateColumnVisibility(showAnchor, showPreIPO);

        if (filtered.length === 0) {
            if (noData) noData.classList.remove('hidden');
            return;
        }
        if (noData) noData.classList.add('hidden');

        // 6. Render Rows
        filtered.forEach(company => {
            const row = document.createElement('tr');

            // Company Info — exchange-specific badge
            const isSME = company.issueType && company.issueType.toLowerCase().includes('sme');
            const exchangeStr = (company.exchange || '').toUpperCase();
            let exchangeLabel = '';
            if (exchangeStr.includes('NSE') && exchangeStr.includes('BSE')) {
                exchangeLabel = 'NSE/BSE';
            } else if (exchangeStr.includes('BSE')) {
                exchangeLabel = 'BSE';
            } else if (exchangeStr.includes('NSE')) {
                exchangeLabel = 'NSE';
            }
            const typeLabel = isSME ? 'SME' : 'Mainboard';
            const badgeClass = isSME ? 'badge-sme' : 'badge-main';
            const typeBadge = `<span class="badge ${badgeClass}">${typeLabel} ${exchangeLabel}</span>`;

            // Listing Date Display
            const listingObj = company.allotmentDate;
            let listingDateDisplay = '--';
            if (listingObj) {
                const finalStr = listingObj.adjusted || listingObj.original;
                listingDateDisplay = formatDateSimple(finalStr);
                if (listingObj.isAdjusted) listingDateDisplay += '*';
            }

            // Cells
            const col30 = createDateCell(company.anchor30);
            const col90 = createDateCell(company.anchor90);
            const colPre = createDateCell(company.preIPO);
            const companyIdx = allCompanies.indexOf(company);

            row.className = 'clickable-row';
            row.style.cursor = 'pointer';
            row.setAttribute('data-company-idx', companyIdx);

            row.innerHTML = `
                <td data-label="Company">
                    <span class="company-name">${company.companyName}</span>
                    <div class="company-meta">
                        ${typeBadge}
                    </div>
                </td>
                <td data-label="Listing Date"><span class="date-text text-muted">${listingDateDisplay}</span></td>
                <td class="col-anchor" data-label="30-Day Unlock">${col30}</td>
                <td class="col-anchor" data-label="90-Day Unlock">${col90}</td>
                <td class="col-preipo" data-label="Pre-IPO Lock-in">${colPre}</td>
            `;

            row.addEventListener('click', () => {
                openUnlockModal(company);
            });

            tableBody.appendChild(row);
        });

        // Re-apply visibility to new rows
        updateColumnVisibility(showAnchor, showPreIPO);
    }

    function updateColumnVisibility(showAnchor, showPreIPO) {
        // Headers
        const ths = document.querySelectorAll('#unlockTable th');
        if (ths.length >= 5) {
            // Index 2, 3 are Anchor. Index 4 is Pre-IPO.
            ths[2].style.display = showAnchor ? '' : 'none';
            ths[3].style.display = showAnchor ? '' : 'none';
            ths[4].style.display = showPreIPO ? '' : 'none';
        }

        // Body Cells
        const anchorCells = document.querySelectorAll('.col-anchor');
        const preCells = document.querySelectorAll('.col-preipo');

        anchorCells.forEach(td => td.style.display = showAnchor ? '' : 'none');
        preCells.forEach(td => td.style.display = showPreIPO ? '' : 'none');
    }

    // Helper: Create Date Cell
    function createDateCell(dateObj) {
        if (!dateObj) return '<span class="text-muted">--</span>';

        const finalDateStr = dateObj.adjusted || dateObj.expiryDate || dateObj.original || dateObj.originalDate;
        if (!finalDateStr) return '<span class="text-muted">--</span>';

        const date = new Date(finalDateStr);
        const formatted = formatDateSimple(finalDateStr);
        const badge = getStatusBadge(date);
        const isAdj = dateObj.isAdjusted;

        // Check if past
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const target = new Date(date);
        target.setHours(0, 0, 0, 0);
        const isPast = target < today;

        return `
            <div class="date-cell">
                <span class="date-text ${isAdj ? 'date-adjusted' : ''} ${isPast ? 'text-past' : ''}" 
                      title="${isAdj ? 'Adjusted for holiday' : ''}">${formatted}</span>
                ${badge}
            </div>
        `;
    }

    // Helper: Status Badge
    function getStatusBadge(targetDate) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const t = new Date(targetDate);
        t.setHours(0, 0, 0, 0);

        const diffTime = t - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            // Past
            if (diffDays >= -3) {
                return `<span class="badge-days badge-past-recent">${diffDays}d</span>`;
            }
            return ''; // Older past events
        } else if (diffDays === 0) {
            return '<span class="badge-days badge-today">Today</span>';
        } else if (diffDays === 1) {
            return '<span class="badge-days badge-tomorrow">Tomorrow</span>';
        } else if (diffDays <= 7) {
            return `<span class="badge-days badge-soon">in ${diffDays}d</span>`;
        } else if (diffDays <= 60) {
            return `<span class="badge-days badge-future">in ${diffDays}d</span>`;
        }
        return '';
    }

    // Helper: This Week Range (Mon-Sun)
    function getThisWeekRange() {
        const now = new Date();
        const day = now.getDay(); // 0-6 (Sun-Sat)
        const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is Sunday

        const start = new Date(now.setDate(diff));
        start.setHours(0, 0, 0, 0);

        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);

        return { start, end };
    }

    // Helper: Next Week Range (Mon-Sun of next week)
    function getNextWeekRange() {
        const now = new Date();
        const day = now.getDay(); // 0-6 (Sun-Sat)
        const diff = now.getDate() - day + (day === 0 ? -6 : 1) + 7; // Adjust to next Monday

        const start = new Date(now.setDate(diff));
        start.setHours(0, 0, 0, 0);

        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);

        return { start, end };
    }

    // Helper: This Month Range (1st to last day)
    function getThisMonthRange() {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        start.setHours(0, 0, 0, 0);

        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        end.setHours(23, 59, 59, 999);

        return { start, end };
    }

    // Helper: Last Month Range
    function getLastMonthRange() {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        start.setHours(0, 0, 0, 0);

        const end = new Date(now.getFullYear(), now.getMonth(), 0);
        end.setHours(23, 59, 59, 999);

        return { start, end };
    }

    // Helper: Date Format
    function formatDateSimple(dateStr) {
        if (!dateStr) return '--';
        if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
            const [y, m, d] = dateStr.trim().split('-').map(Number);
            const date = new Date(y, m - 1, d, 12, 0, 0);
            return date.toLocaleDateString('en-GB', {
                day: '2-digit', month: 'short', year: 'numeric'
            });
        }
        const date = new Date(dateStr);
        if (isNaN(date.getTime())) return '--';
        return date.toLocaleDateString('en-GB', {
            day: '2-digit', month: 'short', year: 'numeric'
        });
    }

    function formatDateWithDay(dateStr) {
        if (!dateStr) return '--';
        let date;
        if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
            const [y, m, d] = dateStr.trim().split('-').map(Number);
            date = new Date(y, m - 1, d, 12, 0, 0);
        } else {
            date = new Date(dateStr);
        }
        if (isNaN(date.getTime())) return '--';
        const weekday = date.toLocaleDateString('en-GB', { weekday: 'short' });
        const datePart = date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        return `${weekday}, ${datePart}`;
    }

    // ===== Unlock Timeline Modal =====
    const modal = document.getElementById('preIPOModal');
    const modalClose = document.getElementById('modalClose');
    const modalCompanyName = document.getElementById('modalCompanyName');
    const modalBadge = document.getElementById('modalBadge');
    const modalExchangeBadge = document.getElementById('modalExchangeBadge');
    const modalRefreshBtn = document.getElementById('modalRefreshBtn');

    // Track current modal company for refresh
    let currentModalCompany = null;
    let currentModalTimelineItems = null;

    // Wire modal refresh button
    if (modalRefreshBtn) {
        modalRefreshBtn.addEventListener('click', () => {
            if (!currentModalCompany || modalRefreshBtn.disabled) return;
            modalRefreshBtn.disabled = true;
            modalRefreshBtn.classList.add('spinning');

            // Reset and show loading
            const detailsSection = document.getElementById('unlockDetailsSection');
            const detailsLoading = document.getElementById('unlockDetailsLoading');
            if (detailsSection) detailsSection.style.display = 'none';
            if (detailsLoading) detailsLoading.style.display = 'flex';

            fetchUnlockDetails(currentModalCompany.companyName, currentModalTimelineItems, true)
                .finally(() => {
                    modalRefreshBtn.disabled = false;
                    modalRefreshBtn.classList.remove('spinning');
                });
        });
    }


    function getDateStatus(dateStr) {
        if (!dateStr) return { class: 'tl-na', badge: '<span class="tl-badge tl-badge-na">N/A</span>' };
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const date = new Date(dateStr);
        date.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((date - today) / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            return { class: 'tl-completed', badge: `<span class="tl-badge tl-badge-unlocked">✅ Unlocked ${Math.abs(diffDays)}d ago</span>` };
        } else if (diffDays === 0) {
            return { class: 'tl-today', badge: '<span class="tl-badge tl-badge-today">⚠️ Today!</span>' };
        } else if (diffDays <= 7) {
            return { class: 'tl-upcoming', badge: `<span class="tl-badge tl-badge-upcoming">in ${diffDays}d</span>` };
        } else {
            return { class: 'tl-upcoming', badge: `<span class="tl-badge tl-badge-upcoming">in ${diffDays}d</span>` };
        }
    }

// Helper to dynamically poll if the RHP is extracting
let pollTimer = null;
function pollForNLP(companyName, attempts = 0) {
    if (pollTimer) clearTimeout(pollTimer);
    if (attempts > 15) return; // Stop after ~75 seconds
    
    pollTimer = setTimeout(async () => {
        try {
            const res = await fetch(`/api/unlock-details/${encodeURIComponent(companyName)}`);
            const updatedCompany = await res.json();
            if (updatedCompany && updatedCompany.preIpoInvestors !== undefined) {
                // Extractor finished!
                const index = allCompanies.findIndex(c => c.companyName === companyName);
                if (index !== -1) {
                    allCompanies[index].preIpoInvestors = updatedCompany.preIpoInvestors;
                    allCompanies[index].preIpoWaca = updatedCompany.preIpoWaca;
                    allCompanies[index].rhpUrl = updatedCompany.rhpUrl;
                    
                    const titleEl = document.getElementById('modalCompanyName');
                    if (titleEl && titleEl.textContent === companyName) {
                        openUnlockModal(allCompanies[index]);
                    }
                }
            } else {
                pollForNLP(companyName, attempts + 1);
            }
        } catch (e) {
            console.error('Polling error:', e);
        }
    }, 5000);
}

/**
 * Render a rich, styled table of pre-IPO investors with buy prices, dates, shares, and discount % vs IPO price.
 */
function getValidPreIpoInvestors(investors) {
    if (!Array.isArray(investors) || investors.length === 0) return [];

    const junkRegex = /^(this offer|any applicant,??|any investor|foreign direct investment|mutual funds|alternate investment funds|schemes of arrangement|gift of|incorporat subscriber|reduction of|private limited|trading private|holdings private|advisory private|up private limited|amount to amount estimated|options vested|options exercised|name of|securities,?\s*allotted|capital existing in|capital build-up|padam were|khor ten chun aalam|funds?|category ii|chairman and|who is|pcc -|holds|upto|up to|fresh issue.*|bonus issue.*|offer for sale.*|offer of.*|divided into|reference no\.?|comprising.*|net issue.*|bonus allotment.*|the issue.*|into|nominal value|aggregate nominal.*)$/i;

    return investors.filter(inv => {
        const name = typeof inv === 'string' ? inv : (inv.name || '');
        const cat = typeof inv === 'object' ? (inv.category || inv.type || '') : '';
        const date = typeof inv === 'object' ? (inv.date || '') : '';
        const text = `${name} ${cat} ${date}`.toLowerCase();
        if (/\bpromoter\b/i.test(cat) && !/non[- ]promoter/i.test(cat) && !/selling shareholder|bank|institution|placement|transferee|public|investor/i.test(cat)) return false;
        if (/\bpromoters\b/i.test(cat) && !/non[- ]promoter/i.test(cat) && !/selling shareholder|bank|institution|placement|transferee|public|investor/i.test(cat)) return false;
        if (/\bfounding equity\b/i.test(cat)) return false;
        if (junkRegex.test(name.trim())) return false;
        if (/securities,?\s*allotted/i.test(name) || /capital existing in/i.test(name) || /capital build-up/i.test(name)) return false;
        return name.trim().length >= 3;
    });
}

function renderPreIpoTable(investors, ipoPrice, isModal, companyWaca) {
    if (!investors || investors.length === 0) return '<span class="empty">0 Pre-IPOs</span>';

    const nonPromoters = getValidPreIpoInvestors(investors);

    if (nonPromoters.length === 0) {
        return '<span class="empty" style="font-size:11px; color:var(--text-secondary); font-style:italic;">0 Non-Promoter Pre-IPO Investors (100% Promoter / Group held prior to IPO).</span>';
    }

    const trs = nonPromoters.map(inv => {
        let name = '';
        let date = '—';
        let shares = '—';
        let buyPrice = null;
        let discountPct = null;
        let type = '';
        let priceTag = '';

        if (typeof inv === 'object' && inv !== null) {
            name = inv.name || '—';
            date = inv.date || inv.allotmentDate || inv.transactionDate || (inv.lockInExpiry ? 'Pre-IPO' : '—');
            shares = inv.shares ? (typeof inv.shares === 'number' ? inv.shares.toLocaleString('en-IN') : inv.shares) : '—';
            
            const rawP = inv.buyPrice !== undefined && inv.buyPrice !== null ? inv.buyPrice : 
                         (inv.acquisitionPrice !== undefined && inv.acquisitionPrice !== null ? inv.acquisitionPrice : 
                         (inv.costPerShare !== undefined && inv.costPerShare !== null ? inv.costPerShare : 
                         (inv.price !== undefined && inv.price !== null ? inv.price : null)));
            
            if (rawP !== null && rawP !== '') {
                if (typeof rawP === 'number') {
                    buyPrice = rawP;
                } else if (typeof rawP === 'string') {
                    const parsed = parseFloat(rawP.replace(/[^0-9.]/g, ''));
                    if (!isNaN(parsed)) buyPrice = parsed;
                }
            }
            discountPct = inv.discountPct !== undefined ? inv.discountPct : null;
            type = inv.type || inv.category || '';

            // Check if price is embedded in name, category, or date string (e.g. "Transfer @ ₹90.00", "Round @ ₹250.00", "@ ₹165")
            if (buyPrice === null || isNaN(buyPrice)) {
                const combinedStr = `${name} ${type} ${date}`;
                const m = combinedStr.match(/(?:@|at\s+price\s+of|cost\s*:?|price\s*:?)\s*₹?\s*([\d\.]+)/i) ||
                          combinedStr.match(/₹\s*([\d\.]+)(?:\s*\/\s*sh|\s*per share)?/i);
                if (m && !isNaN(parseFloat(m[1])) && parseFloat(m[1]) > 0) {
                    buyPrice = parseFloat(m[1]);
                }
            }
        } else if (typeof inv === 'string') {
            const priceMatch = inv.match(/(?:@|\()?\s*₹?\s*([\d\.]+)(?:\s*\/\s*sh|\s*per share|\))?/i);
            if (priceMatch && !isNaN(parseFloat(priceMatch[1])) && parseFloat(priceMatch[1]) > 0) {
                buyPrice = parseFloat(priceMatch[1]);
                name = inv.replace(/\(₹?[\d\.]+\)/, '').replace(/@\s*₹?[\d\.]+/, '').trim();
            } else {
                name = inv.trim();
            }
        }

        // Fallback for buyPrice if blank: check WACA or allotment face value
        if (buyPrice === null || isNaN(buyPrice)) {
            const effectiveWaca = (inv && inv.waca !== undefined && inv.waca !== null) ? inv.waca : companyWaca;
            if (effectiveWaca !== undefined && effectiveWaca !== null && effectiveWaca !== '') {
                const parsedWaca = parseFloat(String(effectiveWaca).replace(/[^0-9.]/g, ''));
                if (!isNaN(parsedWaca) && parsedWaca > 0) {
                    buyPrice = parsedWaca;
                    priceTag = ' (WACA)';
                }
            } else if (/subscriber|incorporat|face value\s*only/i.test(`${name} ${type}`)) {
                buyPrice = 10.0;
                priceTag = ' (Par)';
            }
        }

        let discountHtml = '—';
        if (buyPrice !== null && !isNaN(buyPrice) && ipoPrice && !isNaN(ipoPrice) && ipoPrice > 0) {
            const diffPct = Math.round(((buyPrice - ipoPrice) / ipoPrice) * 1000) / 10;
            if (diffPct < -0.1) {
                discountHtml = `<span class="disc-pill disc-below" title="${Math.abs(diffPct)}% below IPO price">-${Math.abs(diffPct)}%</span>`;
            } else if (diffPct > 0.1) {
                discountHtml = `<span class="disc-pill disc-above" title="${diffPct}% above IPO price">+${diffPct}%</span>`;
            }
        }
        const buyPriceStr = buyPrice !== null && !isNaN(buyPrice) ? `₹${buyPrice}${priceTag}` : (companyWaca ? `₹${companyWaca} (WACA)` : '—');
        const ipoPriceStr = ipoPrice ? `₹${ipoPrice}` : '—';

        return `
            <tr>
                <td class="pi-name" style="padding: 4px 6px; font-size: 11px;" title="${name}">
                    <div style="font-weight:600; color:var(--text); line-height: 1.25;">${name}</div>
                    ${type ? `<div style="font-size:10px; color:var(--text-secondary); margin-top:1px;">${type}</div>` : ''}
                </td>
                <td class="pi-date" style="padding: 4px 6px; white-space:nowrap; font-size:10.5px; color:var(--text-secondary);">${date}</td>
                <td class="pi-shares" style="padding: 4px 6px; white-space:nowrap; font-size:10.5px; text-align:right; color:var(--text-secondary);">${shares}</td>
                <td class="pi-price" style="padding: 4px 6px; font-size:11px; font-weight:700; color:var(--text); text-align:right;">${buyPriceStr}</td>
                ${isModal ? `<td class="pi-ipoprice" style="padding: 4px 6px; font-size:10.5px; color:var(--text-secondary); text-align:right;">${ipoPriceStr}</td>` : ''}
                <td class="pi-disc" style="padding: 4px 6px; text-align:center; font-size:10.5px;">${discountHtml}</td>
            </tr>
        `;
    }).join('');

    return `
        <table class="pre-ipo-table" style="font-size: 11px;">
            <thead>
                <tr>
                    <th style="text-align:left; padding: 3px 6px; font-size: 10px;">Investor / Entity</th>
                    <th style="text-align:left; padding: 3px 6px; font-size: 10px;">Date</th>
                    <th style="text-align:right; padding: 3px 6px; font-size: 10px;">Shares</th>
                    <th style="text-align:right; padding: 3px 6px; font-size: 10px;">Buy Price</th>
                    ${isModal ? `<th style="text-align:right; padding: 3px 6px; font-size: 10px;">IPO Price</th>` : ''}
                    <th style="text-align:center; padding: 3px 6px; font-size: 10px;">vs IPO</th>
                </tr>
            </thead>
            <tbody>
                ${trs}
            </tbody>
        </table>
    `;
}

    const JUNK_PRE_IPO_REGEX = /^(this offer|any applicant,??|any investor|foreign direct investment|mutual funds|alternate investment funds|schemes of arrangement|gift of|incorporat subscriber|reduction of|private limited|trading private|holdings private|advisory private|up private limited|amount to amount estimated|options vested|options exercised|name of|securities,?\s*allotted|capital existing in|capital build-up|padam were|khor ten chun aalam|funds?|category ii|chairman and|who is|pcc -|holds)$/i;

    function renderModalAnchorBlock(company, customData) {
        const anchorBlock = document.getElementById('anchorDetailsBlock');
        if (!anchorBlock || !company) return;

        try {
            const rawInvestors = (customData && customData.anchorInvestors !== undefined)
                ? customData.anchorInvestors
                : (company.anchorInvestors || []);

            const anchorShares = (customData && customData.anchorShares !== undefined)
                ? customData.anchorShares
                : (company.anchorShares || 0);

            const anchorUrl = (customData && customData.anchorUrl) || company.anchorUrl;
            const totalShares = (customData && customData.totalShares) || company.totalShares || 0;
            const issuePrice = company.issuePrice || (customData && customData.issuePrice);

            // Normalize and filter out totals or numeric artifacts
            const cleanInvestors = (Array.isArray(rawInvestors) ? rawInvestors : [])
                .map(inv => {
                    if (typeof inv === 'string') {
                        return { name: inv.trim() };
                    } else if (inv && inv.name) {
                        return {
                            name: inv.name.trim(),
                            group: inv.group,
                            shares: inv.shares,
                            sharesFormatted: inv.sharesFormatted,
                            amountCr: inv.amountCr,
                            percent: inv.percent
                        };
                    }
                    return null;
                })
                .filter(inv => {
                    if (!inv || !inv.name) return false;
                    const letters = inv.name.replace(/[^a-zA-Z]/g, '');
                    if (letters.length <= 3) return false;
                    if (/^(total|subtotal|grandtotal|crore|lakhs?|cr)$/i.test(letters)) return false;
                    if (/^[\d,\.\s%]+$/i.test(inv.name)) return false;
                    return true;
                });

            const hasAnchorData = cleanInvestors.length > 0 || anchorShares > 0 || anchorUrl;

            // Top right Anchor Doc link if available
            const topDocLink = anchorUrl 
                ? `<a href="${anchorUrl}" target="_blank" class="doc-btn" style="font-size:10.5px; padding:2px 6px; text-decoration:none; display:inline-flex; align-items:center; gap:3px; background:#ecfdf5; border:1px solid #10b981; color:#065f46; border-radius:4px;"><i class="ph ph-anchor"></i> Anchor Doc (PDF)</a>`
                : '';

            if (!hasAnchorData) {
                const isFixed = (company.issueType && company.issueType.toLowerCase().includes('fixed')) || (company.anchor30 === null && company.anchor90 === null);
                anchorBlock.innerHTML = `
                    <details style="border:none; padding:0;">
                        <summary style="cursor:pointer; font-weight:700; color:var(--text); font-size: 12px; list-style-position: inside; display:flex; justify-content:space-between; align-items:center;">
                            <span style="display:inline-flex; align-items:center; gap:4px;">
                                <span>⚓ Anchor Investors (0)</span>
                            </span>
                            ${topDocLink}
                        </summary>
                        <div class="body" style="margin-top:3px;">
                            <span class="empty" style="font-size:11px; color:var(--text-secondary); font-style:italic;">
                                ${isFixed ? 'Fixed Price Issue — No Anchor institutional portion (100% allotted to Public/HNIs).' : 'No Anchor institutional allocation disclosed for this issue.'}
                            </span>
                        </div>
                    </details>
                `;
                anchorBlock.style.display = 'block';
                return;
            }

            // Compute metrics badges
            let metricsBadges = [];
            if (anchorShares > 0) {
                const sharesFormatted = anchorShares >= 100000 
                    ? (anchorShares / 100000).toFixed(2) + 'lk shares'
                    : anchorShares.toLocaleString('en-IN') + ' shares';
                metricsBadges.push(`<span style="background:rgba(16, 185, 129, 0.12); color:#065f46; padding:2px 5px; border-radius:4px; font-weight:700;">Total: ${sharesFormatted}</span>`);

                if (totalShares > 0) {
                    const pct = ((anchorShares / totalShares) * 100).toFixed(1);
                    metricsBadges.push(`<span style="background:rgba(16, 185, 129, 0.08); color:#065f46; padding:2px 5px; border-radius:4px;">${pct}% of Issue</span>`);
                }

                if (issuePrice && issuePrice > 0) {
                    const valCr = ((anchorShares * issuePrice) / 10000000).toFixed(2);
                    metricsBadges.push(`<span style="background:rgba(16, 185, 129, 0.08); color:#065f46; padding:2px 5px; border-radius:4px;">₹${valCr} Cr</span>`);
                }

                const halfShares = Math.round(anchorShares / 2);
                const halfStr = halfShares >= 100000 ? (halfShares / 100000).toFixed(2) + 'lk' : halfShares.toLocaleString('en-IN');
                metricsBadges.push(`<span style="background:rgba(16, 185, 129, 0.05); color:var(--text-secondary); padding:2px 5px; border-radius:4px; font-size:10.5px;">50% (30d): ${halfStr}</span>`);
                metricsBadges.push(`<span style="background:rgba(16, 185, 129, 0.05); color:var(--text-secondary); padding:2px 5px; border-radius:4px; font-size:10.5px;">50% (90d): ${halfStr}</span>`);
            }

            const metricsHtml = metricsBadges.length > 0
                ? `<div style="display:flex; flex-wrap:wrap; gap:4px; font-size:10.5px; margin-bottom:5px;">${metricsBadges.join('')}</div>`
                : '';

            let investorsGrid = '';
            if (cleanInvestors.length > 0) {
                investorsGrid = `
                    <div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 4px 6px; margin-top: 4px; max-height: 125px; overflow-y: auto; padding-right: 2px;">
                        ${cleanInvestors.map(inv => {
                            let badgeHtml = '';
                            if (inv.sharesFormatted || inv.shares) {
                                const sText = inv.sharesFormatted 
                                    ? (inv.shares && inv.shares >= 100000 ? (inv.shares / 100000).toFixed(2) + 'L' : inv.sharesFormatted)
                                    : (inv.shares >= 100000 ? (inv.shares / 100000).toFixed(2) + 'L' : inv.shares.toLocaleString('en-IN'));
                                const pctText = inv.percent ? ` (${inv.percent}%)` : '';
                                badgeHtml = `<span style="font-weight:700; color:#065f46; font-size:10px; background:rgba(16, 185, 129, 0.12); padding:1px 5px; border-radius:3px; flex-shrink:0; white-space:nowrap;">${sText} shs${pctText}</span>`;
                            }
                            const groupTooltip = inv.group ? ` [${inv.group}]` : '';
                            const fullTitle = `${inv.name}${groupTooltip}${inv.sharesFormatted ? ` - ${inv.sharesFormatted} shares` : ''}${inv.amountCr ? ` (₹${inv.amountCr} Cr)` : ''}`;
                            return `
                            <div style="font-size: 10.5px; font-weight: 600; color: #065f46; background: #ffffff; border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 4px; padding: 2px 6px; display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0;" title="${fullTitle}">
                                <div style="display: flex; align-items: center; gap: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                    <span style="color: #10b981; font-size: 7px; flex-shrink: 0;">●</span>
                                    <span style="overflow: hidden; text-overflow: ellipsis;">${inv.name}</span>
                                </div>
                                ${badgeHtml}
                            </div>
                            `;
                        }).join('')}
                    </div>
                `;
            }

            anchorBlock.innerHTML = `
                <details open style="border:none; padding:0;">
                    <summary style="cursor:pointer; font-weight:700; color:var(--text); font-size: 12px; list-style-position: inside; margin-bottom: 4px; display:flex; justify-content:space-between; align-items:center;">
                        <span style="display:inline-flex; align-items:center; gap:4px;">
                            <span>⚓ Anchor Investors & Allocation (${cleanInvestors.length})</span>
                        </span>
                        ${topDocLink}
                    </summary>
                    <div class="body" style="margin-top:3px;">
                        ${metricsHtml}
                        ${investorsGrid}
                    </div>
                </details>
            `;
            anchorBlock.style.display = 'block';
        } catch (err) {
            console.error('[Modal] Error rendering anchor block:', err);
            anchorBlock.style.display = 'block';
        }
    }

    function renderModalPreIpoBlock(company, customData) {
        const preIpoBlock = document.getElementById('preIpoDetailsBlock');
        if (!preIpoBlock || !company) return;

        try {
            const investors = (customData && customData.preIpoInvestors !== undefined) 
                ? customData.preIpoInvestors 
                : company.preIpoInvestors;

            const waca = (customData && customData.preIpoWaca !== undefined)
                ? customData.preIpoWaca
                : company.preIpoWaca;

            const capUrl = (customData && customData.capitalStructureUrl) || company.capitalStructureUrl;
            const rhpUrl = (customData && customData.rhpUrl) || company.rhpUrl;
            const anchorUrl = (customData && customData.anchorUrl) || company.anchorUrl;
            const issuePrice = company.issuePrice || (customData && customData.issuePrice);

            let topDocLinks = [];
            if (capUrl && (capUrl.toLowerCase().includes('capital_structure') || capUrl.toLowerCase().includes('rhp') || capUrl.toLowerCase().includes('.zip') || capUrl.toLowerCase().includes('.pdf'))) {
                topDocLinks.push(`<a href="${capUrl}" target="_blank" class="doc-btn doc-btn-cap" style="font-size:10.5px; padding:2px 6px; text-decoration:none; display:inline-flex; align-items:center; gap:3px;"><i class="ph ph-file-text"></i> Capital Structure</a>`);
            }
            if (rhpUrl && isValidRHPUrl(rhpUrl) && (!capUrl || capUrl !== rhpUrl)) {
                topDocLinks.push(`<a href="${rhpUrl}" target="_blank" class="doc-btn" style="font-size:10.5px; padding:2px 6px; text-decoration:none; display:inline-flex; align-items:center; gap:3px;"><i class="ph ph-file-pdf"></i> RHP Document</a>`);
            }
            const topDocLink = topDocLinks.length > 0 ? `<div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">${topDocLinks.join('')}</div>` : '';

            if (investors === undefined) {
                preIpoBlock.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 4px;">
                        <span style="font-weight:700; color:var(--text); font-size: 12px;">Pre-IPO Details</span>
                        ${topDocLink}
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; padding:4px 2px; color:var(--text-secondary); font-size:11px;">
                        <div class="loader-spinner" style="width:12px; height:12px; border-width:2px;"></div>
                        <span>Scanning Capital Structure & Pre-IPO Data...</span>
                    </div>
                `;
                preIpoBlock.style.display = 'block';
                return;
            }

            // Filter out promoters from Pre-IPO tab count and display
            const nonPromoters = (Array.isArray(investors) ? investors : []).filter(inv => {
                const name = typeof inv === 'string' ? inv : (inv.name || '');
                const cat = typeof inv === 'object' ? (inv.category || inv.type || '') : '';
                const date = typeof inv === 'object' ? (inv.date || '') : '';
                const text = `${name} ${cat} ${date}`.toLowerCase();
                if (/\bpromoter\b/i.test(cat) && !/selling shareholder|bank|institution|placement|transferee/i.test(cat)) return false;
                if (/\bfounding equity\b/i.test(cat)) return false;
                if (JUNK_PRE_IPO_REGEX.test(name.trim())) return false;
                if (/securities,?\s*allotted/i.test(name) || /capital existing in/i.test(name) || /capital build-up/i.test(name)) return false;
                return name.trim().length >= 3;
            });

            if (nonPromoters.length > 0) {
                const tableHtml = renderPreIpoTable(nonPromoters, issuePrice, false, waca);
                const wacaHtml = waca ? `<div style="margin-top: 5px; font-size: 11px; font-weight: 600; color: var(--text);">Bonus & Split Adjusted WACA: <span style="color: var(--success); font-weight:700;">₹${waca}</span></div>` : '';
                preIpoBlock.innerHTML = `
                    <details open style="border:none; padding:0;">
                        <summary style="cursor:pointer; font-weight:700; color:var(--text); font-size: 12px; list-style-position: inside; margin-bottom: 4px; display:flex; justify-content:space-between; align-items:center;">
                            <span>Pre-IPO Investors & Shareholders (${nonPromoters.length})</span>
                            ${topDocLink}
                        </summary>
                        <div class="body" style="margin-top:3px;">
                            <div class="pre-ipo-table-wrapper" style="max-height: 135px; overflow-y: auto;">${tableHtml}</div>
                            ${wacaHtml}
                        </div>
                    </details>
                `;
                preIpoBlock.style.display = 'block';
            } else {
                preIpoBlock.innerHTML = `
                    <details open style="border:none; padding:0;">
                        <summary style="cursor:pointer; font-weight:700; color:var(--text); font-size: 12px; list-style-position: inside; margin-bottom: 4px; display:flex; justify-content:space-between; align-items:center;">
                            <span>Pre-IPO Investors (0)</span>
                            ${topDocLink}
                        </summary>
                        <div class="body" style="margin-top:3px;">
                            <span class="empty" style="font-size:11px; color:var(--text-secondary); font-style:italic;">0 Non-Promoter Pre-IPO Investors (100% Promoter / Group held prior to IPO).</span>
                        </div>
                    </details>
                `;
                preIpoBlock.style.display = 'block';
            }
        } catch (err) {
            console.error('[Modal] Error rendering pre-ipo block:', err);
            preIpoBlock.style.display = 'block';
        }
    }

    function openUnlockModal(company) {
        // Clear any existing timer just in case
        if (pollTimer) clearTimeout(pollTimer);
        if (!company || !modal) return;

        // Company name & badges
        modalCompanyName.textContent = company.companyName;
        const isSME = company.issueType && company.issueType.toLowerCase().includes('sme');
        const exStr = (company.exchange || '').toUpperCase();
        let exLabel = '';
        if (exStr.includes('NSE') && exStr.includes('BSE')) {
            exLabel = 'NSE/BSE';
        } else if (exStr.includes('BSE')) {
            exLabel = 'BSE';
        } else if (exStr.includes('NSE')) {
            exLabel = 'NSE';
        }
        const modalTypeLabel = isSME ? 'SME' : 'Mainboard';
        modalBadge.innerHTML = isSME
            ? `<span class="badge badge-sme">${modalTypeLabel}</span>`
            : `<span class="badge badge-main">${modalTypeLabel}</span>`;

        // Exchange badge
        if (exLabel) {
            modalExchangeBadge.textContent = exLabel;
            modalExchangeBadge.style.display = '';
        } else {
            modalExchangeBadge.style.display = 'none';
        }

        // Render Anchor & Pre-IPO details blocks in modal
        renderModalAnchorBlock(company);
        renderModalPreIpoBlock(company);

        // Set Issue Price and resetting Live Price
        const issuePriceEl = document.getElementById('modalIssuePrice');
        if (issuePriceEl) {
            issuePriceEl.textContent = company.issuePrice ? '₹' + company.issuePrice.toFixed(2) : '—';
        }
        const livePriceEl = document.getElementById('modalLivePrice');
        if (livePriceEl) {
            livePriceEl.textContent = 'Loading...';
            livePriceEl.className = 'price-value'; // reset classes
        }

        // Timeline items
        const items = [
            { id: 'Listing', dateObj: company.allotmentDate, label: 'Listing Date' },
            { id: 'Anchor30', dateObj: company.anchor30, label: '1-Month Anchor Unlock' },
            { id: 'Anchor90', dateObj: company.anchor90, label: '3-Month Anchor Unlock' },
            { id: 'PreIPO', dateObj: company.preIPO, label: 'Pre-IPO Lock-in Expiry' }
        ];

        items.forEach(item => {
            const dateEl = document.getElementById(`tl${item.id}Date`);
            const statusEl = document.getElementById(`tl${item.id}Status`);
            const timelineEl = document.getElementById(`timeline${item.id}`);
            const subEl = document.getElementById(`tl${item.id}Sub`);

            let dateStr = null;
            if (item.dateObj) {
                if (item.id === 'PreIPO') {
                    dateStr = item.dateObj.expiryDate || item.dateObj.originalDate;
                } else {
                    dateStr = item.dateObj.adjusted || item.dateObj.original;
                }
            }

            if (dateStr) {
                dateEl.textContent = formatDateSimple(dateStr);
                if (item.dateObj && item.dateObj.isAdjusted) {
                    dateEl.textContent += ' *';
                }
            } else {
                dateEl.textContent = '—';
            }

            const status = getDateStatus(dateStr);
            statusEl.innerHTML = status.badge;

            // Clear sub-labels (will be populated from BSE data)
            if (subEl) subEl.textContent = '';

            // Set class on timeline item
            timelineEl.className = 'timeline-item ' + status.class;
        });

        // Reset unlock details
        const detailsSection = document.getElementById('unlockDetailsSection');
        const detailsLoading = document.getElementById('unlockDetailsLoading');
        const detailsContent = document.getElementById('unlockDetailsContent');
        const detailsNotice = document.getElementById('unlockDetailsNotice');

        if (detailsSection) detailsSection.style.display = 'none';
        if (detailsLoading) detailsLoading.style.display = 'flex';

        // Show modal
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';

        // Store for refresh button
        currentModalCompany = company;
        currentModalTimelineItems = items;

        // Fetch BSE Annexure-I unlock details (async, non-blocking)
        fetchUnlockDetails(company.companyName, items);
    }

    // Fetch and display BSE unlock details
    async function fetchUnlockDetails(companyName, timelineItems, force = false) {
        const detailsSection = document.getElementById('unlockDetailsSection');
        const detailsLoading = document.getElementById('unlockDetailsLoading');
        const detailsContent = document.getElementById('unlockDetailsContent');
        const detailsNotice = document.getElementById('unlockDetailsNotice');

        try {
            const url = `/api/unlock-details/${encodeURIComponent(companyName)}${force ? '?force=true' : ''}`;
            const resp = await fetch(url);
            let data = await resp.json();

            // If server needs client-side BSE fetch (WAF bypass)
            if (data.needsClientFetch && data.bseNoticeId) {
                console.log(`[BSE/Client] Server needs client fetch for notice: ${data.bseNoticeId}`);
                if (detailsLoading) {
                    detailsLoading.innerHTML = '<span class="spinner"></span> Fetching from BSE...';
                }
                data = await clientFetchBSENotice(companyName, data.bseNoticeId);
            }

            // If server needs client-side BSE search (both bsesme.com and bseindia.com blocked)
            if (data.needsBSESearch && data.listingDate) {
                console.log(`[BSE/Client] Server needs client search near ${data.listingDate}`);
                if (detailsLoading) {
                    detailsLoading.innerHTML = '<span class="spinner"></span> Searching BSE notices...';
                }
                data = await clientSearchBSENotice(companyName, data.listingDate);
            }

            if (detailsLoading) detailsLoading.style.display = 'none';

            // Update global allCompanies entry with fresh pre-IPO and anchor data from server
            const idx = allCompanies.findIndex(c => c.companyName === companyName);
            if (idx !== -1) {
                if (data.preIpoInvestors !== undefined) allCompanies[idx].preIpoInvestors = data.preIpoInvestors;
                if (data.preIpoWaca !== undefined) allCompanies[idx].preIpoWaca = data.preIpoWaca;
                if (data.capitalStructureUrl !== undefined) allCompanies[idx].capitalStructureUrl = data.capitalStructureUrl;
                if (data.rhpUrl !== undefined) allCompanies[idx].rhpUrl = data.rhpUrl;
                if (data.anchorUrl !== undefined) allCompanies[idx].anchorUrl = data.anchorUrl;
                if (data.anchorInvestors !== undefined) allCompanies[idx].anchorInvestors = data.anchorInvestors;
                if (data.anchorShares !== undefined) allCompanies[idx].anchorShares = data.anchorShares;
                if (data.totalShares !== undefined) allCompanies[idx].totalShares = data.totalShares;
            }

            // Update Anchor and Pre-IPO details block in modal with fresh data from server
            const isModalTarget = currentModalCompany && (
                currentModalCompany.companyName === companyName ||
                currentModalCompany.companyName.trim().toLowerCase() === companyName.trim().toLowerCase()
            );
            if (isModalTarget) {
                if (data.preIpoInvestors !== undefined) currentModalCompany.preIpoInvestors = data.preIpoInvestors;
                if (data.preIpoWaca !== undefined) currentModalCompany.preIpoWaca = data.preIpoWaca;
                if (data.capitalStructureUrl !== undefined) currentModalCompany.capitalStructureUrl = data.capitalStructureUrl;
                if (data.rhpUrl !== undefined) currentModalCompany.rhpUrl = data.rhpUrl;
                if (data.anchorUrl !== undefined) currentModalCompany.anchorUrl = data.anchorUrl;
                if (data.anchorInvestors !== undefined) currentModalCompany.anchorInvestors = data.anchorInvestors;
                if (data.anchorShares !== undefined) currentModalCompany.anchorShares = data.anchorShares;
                if (data.totalShares !== undefined) currentModalCompany.totalShares = data.totalShares;

                renderModalAnchorBlock(currentModalCompany, data);
                renderModalPreIpoBlock(currentModalCompany, data);
            }

            // Update Live Price
            const liveEl = document.getElementById('modalLivePrice');
            if (liveEl) {
                if (data.liveMarketPrice && data.liveMarketPrice.price) {
                    liveEl.textContent = '₹' + data.liveMarketPrice.price.toFixed(2);
                    // Add subtle color context
                    if (currentModalCompany && currentModalCompany.issuePrice) {
                        if (data.liveMarketPrice.price > currentModalCompany.issuePrice) {
                            liveEl.style.color = 'var(--success-text)';
                        } else if (data.liveMarketPrice.price < currentModalCompany.issuePrice) {
                            liveEl.style.color = 'var(--warning-text)';
                        }
                    }
                } else {
                    liveEl.textContent = 'Unlisted';
                    liveEl.style.color = 'var(--text-muted)';
                }
            }

            if (data.isScannedPDF || (data.found && data.unlockEvents && data.unlockEvents.length === 0)) {
                if (detailsSection) detailsSection.style.display = 'block';
                const detailsTitle = document.getElementById('unlockDetailsTitle');
                if (detailsTitle) detailsTitle.textContent = '⚠️ Scanned Document Viewer';
                if (detailsNotice) detailsNotice.textContent = 'Displaying original Annexure PDF';

                if (detailsContent) {
                    let pdfHtml = '';
                    if (data.localPdfUrl) {
                        pdfHtml = `<iframe src="${data.localPdfUrl}#view=FitH" width="100%" height="450px" style="border: 1px solid #ccc; border-radius: 8px; margin-top: 15px; display: block; background: #fff;"></iframe>`;
                    } else if (data.noticeId && data.source === 'BSE') {
                        // Cached response without blob: Button to fetch it securely via browser
                        pdfHtml = `
                            <button id="btnFetchPdfViewer" class="filter-btn" style="margin-top: 15px; font-weight: bold; padding: 10px 20px; background: var(--accent-light); color: var(--primary); border: none; border-radius: 4px; cursor: pointer;">
                                Load Embedded PDF Viewer
                            </button>
                        `;
                    } else {
                        pdfHtml = `<a href="https://www.bseindia.com/markets/MarketInfo/DispNewNoticesCirculars.aspx?page=${data.noticeId}" target="_blank" style="display:inline-block; margin-top: 15px; font-weight: bold;">View Notice on BSE</a>`;
                    }

                    detailsContent.innerHTML = `
                        <div style="text-align: center; padding: 20px; color: var(--warning-text); background: rgba(239, 154, 154, 0.1); border-radius: 8px;">
                            The Annexure PDF for this company is an image scan and cannot be parsed autonomously. Please verify its lock-in dates manually from the embedded document below.
                            ${pdfHtml}
                        </div>
                    `;

                    if (!data.localPdfUrl && data.noticeId && data.source === 'BSE') {
                        const btnFetch = document.getElementById('btnFetchPdfViewer');
                        if (btnFetch) {
                            btnFetch.addEventListener('click', async (e) => {
                                e.target.textContent = 'Downloading PDF securely...';
                                e.target.style.opacity = '0.7';
                                e.target.style.cursor = 'wait';
                                e.target.disabled = true;
                                try {
                                    const freshData = await clientFetchBSENotice(companyName, data.noticeId);
                                    if (freshData && freshData.localPdfUrl) {
                                        const newIframe = document.createElement('iframe');
                                        newIframe.src = freshData.localPdfUrl + '#view=FitH';
                                        newIframe.width = '100%';
                                        newIframe.height = '450px';
                                        newIframe.style.cssText = 'border: 1px solid #ccc; border-radius: 8px; margin-top: 15px; display: block; background: #fff;';
                                        e.target.parentNode.replaceChild(newIframe, e.target);
                                    } else {
                                        e.target.textContent = 'Failed to load PDF view. Check internet connection.';
                                    }
                                } catch (err) {
                                    e.target.textContent = 'Error securely downloading PDF.';
                                    e.target.style.cursor = 'pointer';
                                    e.target.disabled = false;
                                }
                            });
                        }
                    }
                }
                return;
            }

            if (!data.found || !data.unlockEvents) {
                // No data — hide section
                if (detailsSection) detailsSection.style.display = 'none';
                return;
            }

            // Show the details section with correct source label
            if (detailsSection) detailsSection.style.display = '';
            const detailsTitle = document.getElementById('unlockDetailsTitle');

            let isNSE = data.source === 'NSE';
            let isBSE = data.source === 'BSE';

            // Explicitly force inference from actual company exchange if available to correct bad cache labels
            if (currentModalCompany && currentModalCompany.exchange) {
                const ex = currentModalCompany.exchange.toUpperCase();
                if (ex === 'BSE SME' || ex === 'BSE') {
                    isNSE = false;
                    isBSE = true;
                } else if (ex === 'NSE SME' || ex === 'NSE') {
                    isNSE = true;
                    isBSE = false;
                } else {
                    // Hybrid or generic fallback
                    if (ex.includes('NSE')) isNSE = true;
                    else if (ex.includes('BSE')) isBSE = true;
                }
            }

            // Figure out the source document link (direct PDF takes priority)
            let linkHref = '';
            if (data.pdfUrl) {
                if (data.pdfUrl.toLowerCase().endsWith('.zip')) {
                    // Pipe NSE ZIP files through the backend proxy to extract the PDF on-the-fly
                    linkHref = `/api/nse-pdf?url=${encodeURIComponent(data.pdfUrl)}`;
                } else {
                    linkHref = data.pdfUrl;
                }
            } else if ((isBSE || data.source === 'BSE') && data.noticeId) {
                linkHref = `https://www.bseindia.com/markets/MarketInfo/DispNewNoticesCirculars.aspx?page=${data.noticeId}`;
            }

            if (detailsTitle) {
                const titleText = isNSE ? '📊 NSE Circular Details' : '📊 BSE Circular Details';

                if (linkHref) {
                    detailsTitle.innerHTML = `<a href="${linkHref}" target="_blank" style="text-decoration:none; color:inherit; border-bottom: 2px solid var(--accent); padding-bottom: 2px; transition: color 0.2s;" onmouseover="this.style.color='var(--accent)'" onmouseout="this.style.color='inherit'">${titleText}</a>`;
                } else {
                    detailsTitle.textContent = titleText;
                }
            }
            if (detailsNotice) {
                const sourceLabel = isNSE ? 'NSE' : 'BSE';
                detailsNotice.textContent = `${sourceLabel}: ${data.noticeId || data.circNumber || '—'}`;
            }

            // Build bar chart HTML
            let html = '';
            for (const event of data.unlockEvents) {
                if (event.percentage < 0.1) continue; // Skip negligible entries

                let label = event.label || '';
                let fillClass = 'fill-locked';
                if (event.date === null) {
                    label = label || 'Not locked';
                    fillClass = 'fill-free';
                } else {
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const eventDate = new Date(event.date);
                    if (eventDate <= today) {
                        fillClass = 'fill-unlocked';
                        label = '✅ ' + formatDateSimple(event.date + 'T00:00:00.000Z');
                    } else {
                        label = formatDateSimple(event.date + 'T00:00:00.000Z');
                    }
                }

                html += `
                    <div class="unlock-bar-row">
                        <span class="unlock-bar-label">${label}</span>
                        <div class="unlock-bar-container">
                            <div class="unlock-bar-fill ${fillClass}" style="width: ${Math.max(event.percentage, 1)}%"></div>
                        </div>
                        <span class="unlock-bar-pct">${event.percentage}%</span>
                        <span class="unlock-bar-shares">${event.shares.toLocaleString()}</span>
                    </div>
                `;
            }

            if (detailsContent) detailsContent.innerHTML = html;

            // Match unlock events to timeline items and show % as sub-labels
            matchUnlockToTimeline(data.unlockEvents, timelineItems);

        } catch (err) {
            console.error('Failed to fetch unlock details:', err);
            if (detailsLoading) detailsLoading.style.display = 'none';
        }
    }

    /**
     * Client-side BSE notice fetching.
     * Browsers bypass BSE's Akamai WAF, so we fetch the notice page directly,
     * extract the Annexure-I PDF link, download it, and send to server for parsing.
     */
    async function clientFetchBSENotice(companyName, noticeId) {
        try {
            const noticeUrl = `https://www.bseindia.com/markets/MarketInfo/DispNewNoticesCirculars.aspx?page=${noticeId}`;
            console.log(`[BSE/Client] Fetching notice page: ${noticeUrl}`);

            const pageResp = await fetch(noticeUrl);
            if (!pageResp.ok) {
                console.error(`[BSE/Client] Notice page returned ${pageResp.status}`);
                return { found: false };
            }

            const html = await pageResp.text();

            // Parse HTML to find Annexure-I link
            const parser = new DOMParser();
            const doc = parser.parseFromString(html, 'text/html');
            let annexureUrl = null;

            doc.querySelectorAll('a').forEach(a => {
                const text = (a.textContent || '').trim().toLowerCase();
                const href = a.getAttribute('href') || '';

                if (text.includes('annexure') && (text.includes('ii') || text.includes(' 2'))) {
                    return; // Skip Annexure II entirely
                }

                // Match Annexure-I but not Annexure-II
                if (text.includes('annexure-i') || text.includes('annexure - i')) {
                    if (!annexureUrl) annexureUrl = href;
                } else if (text === 'annexure-i.pdf' || text === 'annexure - i.pdf') {
                    if (!annexureUrl) annexureUrl = href;
                } else if (text.includes('annexure') && text.includes('.pdf') && !text.includes('annexure_')) {
                    if (!annexureUrl) annexureUrl = href;
                } else if ((text.includes('annexure i') || text.includes('annexure 1'))) {
                    if (!annexureUrl) annexureUrl = href;
                } else if ((text.includes('annexure') || text.includes('annex')) && href.includes('DownloadAttach')) {
                    if (!annexureUrl) annexureUrl = href;
                }
            });

            if (!annexureUrl) {
                console.error('[BSE/Client] No Annexure-I link found on notice page');
                return { found: false };
            }

            // Make URL absolute if needed
            if (annexureUrl.startsWith('/')) {
                annexureUrl = 'https://www.bseindia.com' + annexureUrl;
            } else if (!annexureUrl.startsWith('http')) {
                annexureUrl = 'https://www.bseindia.com/markets/MarketInfo/' + annexureUrl;
            }

            console.log(`[BSE/Client] Downloading PDF: ${annexureUrl}`);

            // Download the PDF
            const pdfResp = await fetch(annexureUrl);
            if (!pdfResp.ok) {
                console.error(`[BSE/Client] PDF download returned ${pdfResp.status}`);
                return { found: false };
            }

            const pdfBuffer = await pdfResp.arrayBuffer();
            console.log(`[BSE/Client] PDF downloaded: ${(pdfBuffer.byteLength / 1024).toFixed(1)} KB`);

            // Send PDF to server for parsing
            const parseResp = await fetch(
                `/api/parse-bse-pdf?company=${encodeURIComponent(companyName)}&noticeId=${encodeURIComponent(noticeId)}&pdfUrl=${encodeURIComponent(annexureUrl)}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: pdfBuffer
                }
            );

            const result = await parseResp.json();

            try {
                // Generate a local ObjectURL matching the raw bytes to bypass BSE X-Frame-Options DOM restrictions
                const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
                result.localPdfUrl = URL.createObjectURL(blob);
            } catch (blobErr) {
                console.warn('[BSE/Client] Local Blob assignment failed:', blobErr);
            }

            return result;

        } catch (err) {
            console.error('[BSE/Client] Error:', err);
            return { found: false };
        }
    }

    /**
     * Client-side BSE notice search.
     * Brute-force scans notice IDs around the listing date from the browser.
     * Format: YYYYMMDD-N where N is 1-100
     */
    async function clientSearchBSENotice(companyName, listingDateISO) {
        try {
            const listDate = new Date(listingDateISO);
            if (isNaN(listDate.getTime())) return { found: false };

            // Normalize company name for matching
            const normalized = companyName
                .toUpperCase()
                .replace(/ (LTD|LIMITED|INDIA|PRIVATE|PVT)\.?/g, '')
                .replace(/[^A-Z0-9]/g, ' ') // replace punctuation with spaces so acronyms dont glue (H.M. -> H M)
                .trim();
            const words = normalized.split(/\s+/).filter(w => w.length >= 3);

            console.log(`[BSE/Client] Searching for "${normalized}" near ${listingDateISO.substring(0, 10)}`);

            // Generate dates to scan: day before listing through day after
            const dates = [];
            for (let offset = -1; offset <= 1; offset++) {
                const d = new Date(listDate);
                d.setDate(d.getDate() + offset);
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                dates.push(`${y}${m}${day}`);
            }

            // Scan each date, checking notice IDs in batches
            for (const dateStr of dates) {
                console.log(`[BSE/Client] Scanning date: ${dateStr}`);

                for (let start = 1; start <= 80; start += 5) {
                    const batch = [];
                    for (let i = start; i < start + 5 && i <= 80; i++) {
                        batch.push(`${dateStr}-${i}`);
                    }

                    const results = await Promise.allSettled(
                        batch.map(async (noticeId) => {
                            const url = `https://www.bseindia.com/markets/MarketInfo/DispNewNoticesCirculars.aspx?page=${noticeId}`;
                            try {
                                const resp = await fetch(url);
                                if (!resp.ok) return null;
                                const html = await resp.text();
                                if (html.length < 5000) return null; // Error/empty page

                                const upper = html.toUpperCase();

                                // Check if this is a listing notice
                                if (!upper.includes('LISTING') && !upper.includes('SHARES ADMITTED')) return null;

                                // Check if company name matches strictly
                                if (words.length === 0) return null;
                                const primaryWord = words[0];
                                if (!upper.includes(primaryWord)) return null;

                                const matchCount = words.filter(w => upper.includes(w)).length;
                                const requiredMatches = words.length <= 2 ? words.length : (words.length - 1);
                                if (matchCount < requiredMatches) return null;

                                // MUST have an annexure pdf link to be the actual listing circular we need
                                if (!upper.includes('ANNEXURE') || !upper.includes('.PDF')) {
                                    return null;
                                }

                                console.log(`[BSE/Client] Found strict match: ${noticeId} (${matchCount}/${words.length} words, primary: ${primaryWord})`);
                                return noticeId;
                            } catch {
                                return null;
                            }
                        })
                    );

                    for (const r of results) {
                        if (r.status === 'fulfilled' && r.value) {
                            // Found the notice! Now fetch annexure
                            return await clientFetchBSENotice(companyName, r.value);
                        }
                    }
                }
            }

            console.log('[BSE/Client] No matching notice found');
            return { found: false };
        } catch (err) {
            console.error('[BSE/Client] Search error:', err);
            return { found: false };
        }
    }

    // Match BSE unlock events to timeline items based on date proximity
    function matchUnlockToTimeline(unlockEvents, timelineItems) {
        const datedEvents = unlockEvents.filter(e => e.date && e.percentage >= 0.5);

        for (const tlItem of timelineItems) {
            if (tlItem.id === 'Listing') continue; // Listing date doesn't have unlock %

            let dateStr = null;
            if (tlItem.dateObj) {
                if (tlItem.id === 'PreIPO') {
                    dateStr = tlItem.dateObj.expiryDate || tlItem.dateObj.originalDate;
                } else {
                    dateStr = tlItem.dateObj.adjusted || tlItem.dateObj.original;
                }
            }
            if (!dateStr) continue;

            const tlDate = new Date(dateStr);
            tlDate.setHours(0, 0, 0, 0);

            // Find closest circular unlock event within 5 days
            let bestMatch = null;
            let bestDiff = Infinity;
            for (const event of datedEvents) {
                const eventDate = new Date(event.date);
                const diff = Math.abs(tlDate - eventDate) / (1000 * 60 * 60 * 24);
                if (diff < bestDiff && diff <= 5) {
                    bestDiff = diff;
                    bestMatch = event;
                }
            }

            if (bestMatch) {
                const subEl = document.getElementById(`tl${tlItem.id}Sub`);
                if (subEl) subEl.textContent = `${bestMatch.percentage}% unlock`;

                // Override the calculated date with the actual circular date
                // (the circular has the authoritative lock-in date from NSE/BSE)
                if (bestDiff > 0) {
                    const dateEl = document.getElementById(`tl${tlItem.id}Date`);
                    if (dateEl) {
                        dateEl.textContent = formatDateSimple(bestMatch.date + 'T00:00:00.000Z');
                    }

                    // Also update the status badge since the date changed
                    const statusEl = document.getElementById(`tl${tlItem.id}Status`);
                    if (statusEl) {
                        const status = getDateStatus(bestMatch.date);
                        statusEl.innerHTML = status.badge;
                    }

                    // Update the timeline item class
                    const timelineEl = document.getElementById(`timeline${tlItem.id}`);
                    if (timelineEl) {
                        const status = getDateStatus(bestMatch.date);
                        timelineEl.className = 'timeline-item ' + status.class;
                    }
                }
            }
        }
    }

    function closeModal() {
        if (!modal) return;
        modal.classList.add('hidden');
        document.body.style.overflow = '';
    }

    // Close handlers
    if (modalClose) modalClose.addEventListener('click', closeModal);
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
    }
    // --- Views Logic ---
    const navTrackerBtn = document.getElementById('navTrackerBtn');
    const navUpcomingBtn = document.getElementById('navUpcomingBtn');
    const navCircuitBtn = document.getElementById('navCircuitBtn');

    const viewTracker = document.getElementById('viewTracker');
    const viewUpcomingIPOs = document.getElementById('viewUpcomingIPOs');
    const viewCircuitFilter = document.getElementById('viewCircuitFilter');
    const upcomingList = document.getElementById('upcomingList');

    function switchView(activeNav, activeView) {
        if (navTrackerBtn) navTrackerBtn.classList.remove('active');
        if (navUpcomingBtn) navUpcomingBtn.classList.remove('active');
        if (navCircuitBtn) navCircuitBtn.classList.remove('active');
        if (activeNav) activeNav.classList.add('active');

        if (viewTracker) { viewTracker.classList.remove('active'); viewTracker.classList.add('hidden'); }
        if (viewUpcomingIPOs) { viewUpcomingIPOs.classList.remove('active'); viewUpcomingIPOs.classList.add('hidden'); }
        if (viewCircuitFilter) { viewCircuitFilter.classList.remove('active'); viewCircuitFilter.classList.add('hidden'); }
        if (activeView) { activeView.classList.add('active'); activeView.classList.remove('hidden'); }
    }

    if (navTrackerBtn) {
        navTrackerBtn.addEventListener('click', () => {
            if (window.location.hash !== '#tracker') history.replaceState(null, '', '#tracker');
            switchView(navTrackerBtn, viewTracker);
            renderTable(); // ensure main table renders
        });
    }

    let upcomingAutoSynced = false;
    if (navUpcomingBtn) {
        navUpcomingBtn.addEventListener('click', async () => {
            if (window.location.hash !== '#upcoming') history.replaceState(null, '', '#upcoming');
            switchView(navUpcomingBtn, viewUpcomingIPOs);
            try {
                if (allCompanies.length === 0) {
                    upcomingList.innerHTML = '<div class="no-data"><p>Loading IPO data...</p></div>';
                    const res = await loadCompanyData();
                    const lastScrapedStr = res?.dbStats?.lastScraped?.time;
                    const isStale = !lastScrapedStr || (Date.now() - new Date(lastScrapedStr).getTime() > 2 * 60 * 60 * 1000);
                    if (isStale && !upcomingAutoSynced) {
                        upcomingAutoSynced = true;
                        upcomingList.innerHTML = '<div class="no-data"><p>Syncing latest open &amp; upcoming IPOs...</p></div>';
                        await fetch('/api/sync-chittorgarh', { method: 'POST' }).catch(() => {});
                        await loadCompanyData();
                    }
                    renderUpcomingIPOs();
                } else {
                    renderUpcomingIPOs();
                }
            } catch (err) {
                upcomingList.innerHTML = '<div class="no-data"><p style="color:var(--danger)">Failed to load data.</p></div>';
            }
        });
    }

    // Hash routing support for direct links (e.g. #upcoming, #circuit)
    function handleHashRoute() {
        const hash = window.location.hash.toLowerCase();
        if (hash === '#upcoming') {
            if (navUpcomingBtn) navUpcomingBtn.click();
        } else if (hash === '#circuit' || hash === '#circuit-filter') {
            if (navCircuitBtn) navCircuitBtn.click();
        } else if (hash === '#tracker') {
            if (navTrackerBtn) navTrackerBtn.click();
        }
    }
    window.addEventListener('hashchange', handleHashRoute);
    // Check initial hash route after DOM initialization
    setTimeout(handleHashRoute, 0);

    // Wire Upcoming/Open checkbox filters
    const filterUpcomingBox = document.getElementById('filterUpcoming');
    const filterOpenBox = document.getElementById('filterOpen');
    if (filterUpcomingBox) filterUpcomingBox.addEventListener('change', () => renderUpcomingIPOs());
    if (filterOpenBox) filterOpenBox.addEventListener('change', () => renderUpcomingIPOs());

    // Wire Upcoming IPO refresh button — actively probes missing Anchor & Pre-IPO data
    const refreshUpcomingBtn = document.getElementById('refreshUpcomingBtn');
    if (refreshUpcomingBtn) {
        refreshUpcomingBtn.addEventListener('click', async () => {
            const originalBtnHtml = refreshUpcomingBtn.innerHTML;
            refreshUpcomingBtn.disabled = true;
            refreshUpcomingBtn.innerHTML = '<span class="loader-spinner" style="width:12px;height:12px;border-width:2px;display:inline-block;vertical-align:middle;margin-right:6px;"></span> Probing...';

            upcomingList.innerHTML = `
                <div class="no-data" style="padding: 30px 20px; background: rgba(79, 70, 229, 0.04); border-radius: 12px; border: 1px dashed rgba(79, 70, 229, 0.2);">
                    <div class="loader-spinner" style="margin: 0 auto 12px; width: 28px; height: 28px;"></div>
                    <p style="font-weight: 700; color: var(--text); font-size: 1.05rem;">🔍 Probing upcoming IPOs for latest Anchor & Pre-IPO data...</p>
                    <p style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 6px;">Scanning Chittorgarh subscription lists, IPO Premium filings & RHP capital structure documents where data is currently 0 or missing.</p>
                </div>
            `;

            try {
                const probeResp = await fetch('/api/probe-upcoming', { method: 'POST' });
                const probeRes = await probeResp.json();
                
                if (probeRes.companies && Array.isArray(probeRes.companies)) {
                    allCompanies = probeRes.companies;
                    if (probeRes.lastRefreshed && lastUpdated) {
                        lastUpdated.textContent = new Date(probeRes.lastRefreshed).toLocaleString();
                    }
                    updateStats();
                } else {
                    await loadCompanyData(false);
                }

                renderUpcomingIPOs();

                // Show notification banner with details of updated company and fields
                const noticeDiv = document.createElement('div');
                if (probeRes.updatedCount > 0 && probeRes.probeLog && probeRes.probeLog.length > 0) {
                    const companyDetails = probeRes.probeLog.map(p => {
                        const fieldsStr = p.updatedFields && p.updatedFields.length > 0 ? ` (${p.updatedFields.join(', ')})` : '';
                        return `<strong>${p.company}</strong>${fieldsStr}`;
                    }).join('; ');

                    noticeDiv.style.cssText = 'background: #ecfdf5; border: 1px solid #10b981; color: #065f46; padding: 10px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 13.5px; font-weight: 600; display:flex; align-items:center; justify-content:space-between; animation: fadeIn 0.3s ease;';
                    noticeDiv.innerHTML = `
                        <span>✨ Successfully probed ${probeRes.totalProbed} upcoming IPOs — updated ${companyDetails}!</span>
                        <span style="cursor:pointer; font-size:16px; margin-left:12px;" onclick="this.parentElement.remove()">&times;</span>
                    `;
                    upcomingList.insertBefore(noticeDiv, upcomingList.firstChild);
                } else {
                    noticeDiv.style.cssText = 'background: #f0fdf4; border: 1px solid #86efac; color: #166534; padding: 10px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 13.5px; font-weight: 600; display:flex; align-items:center; justify-content:space-between; animation: fadeIn 0.3s ease;';
                    noticeDiv.innerHTML = `
                        <span>✨ Probed ${probeRes.totalProbed || 25} upcoming IPOs — all Anchor, Pre-IPO, pricing, and allotment data are already up to date!</span>
                        <span style="cursor:pointer; font-size:16px; margin-left:12px;" onclick="this.parentElement.remove()">&times;</span>
                    `;
                    upcomingList.insertBefore(noticeDiv, upcomingList.firstChild);
                }
            } catch (err) {
                console.error('[Upcoming Refresh] Failed:', err);
                upcomingList.innerHTML = '<div class="no-data"><p style="color:var(--danger)">Failed to probe upcoming data. Please check connection.</p></div>';
            } finally {
                refreshUpcomingBtn.disabled = false;
                refreshUpcomingBtn.innerHTML = originalBtnHtml;
            }
        });
    }

    if (navCircuitBtn) {
        navCircuitBtn.addEventListener('click', () => {
            if (window.location.hash !== '#circuit') history.replaceState(null, '', '#circuit');
            switchView(navCircuitBtn, viewCircuitFilter);
            loadCircuitFilterData();
        });
    }

    // --- 10 Trading Days Post-Listing (20% Circuit Filter) Logic ---
    let circuitAllResults = [];
    let circuitFilterType = 'all'; // 'all' | 'imminent' | 'Mainboard' | 'SME' | 'upcoming'
    let circuitSortMode = 'circuitDate'; // 'circuitDate' | 'remaining' | 'name'
    let circuitDataLoaded = false;

    const refreshCircuitBtn = document.getElementById('refreshCircuitBtn');
    const circuitSearchInput = document.getElementById('circuitSearch');

    // Type filter buttons
    document.querySelectorAll('.circuit-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            circuitFilterType = btn.dataset.type;
            document.querySelectorAll('.circuit-type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            applyCircuitFilter();
        });
    });

    // Sort buttons
    ['circuitSortDate', 'circuitSortRemaining', 'circuitSortName'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) {
            btn.addEventListener('click', () => {
                circuitSortMode = btn.dataset.sort;
                ['circuitSortDate', 'circuitSortRemaining', 'circuitSortName'].forEach(b => {
                    const el = document.getElementById(b);
                    if (el) el.classList.remove('active');
                });
                btn.classList.add('active');
                applyCircuitFilter();
            });
        }
    });

    if (circuitSearchInput) circuitSearchInput.addEventListener('input', applyCircuitFilter);

    if (refreshCircuitBtn) {
        refreshCircuitBtn.addEventListener('click', () => loadCircuitFilterData(true));
    }

    async function loadCircuitFilterData(force = false) {
        if (circuitDataLoaded && !force) return;
        const circuitLoading = document.getElementById('circuitLoading');
        const circuitNoData = document.getElementById('circuitNoData');
        const circuitTableBody = document.getElementById('circuitTableBody');
        const circuitLastUpdated = document.getElementById('circuitLastUpdated');
        if (!circuitTableBody) return;

        if (circuitLoading) circuitLoading.classList.remove('hidden');
        if (circuitNoData) circuitNoData.classList.add('hidden');
        const originalRefreshHtml = refreshCircuitBtn ? refreshCircuitBtn.innerHTML : '';
        if (force && refreshCircuitBtn) {
            refreshCircuitBtn.disabled = true;
            refreshCircuitBtn.innerHTML = '<span class="icon spinner-icon">↻</span> Refreshing...';
        }

        try {
            const resp = await fetch(force ? '/api/circuit-filter-ipos?refresh=true' : '/api/circuit-filter-ipos');
            const data = await resp.json();
            if (circuitLoading) circuitLoading.classList.add('hidden');

            if (data.results && Array.isArray(data.results)) {
                circuitAllResults = data.results;
                circuitDataLoaded = true;

                if (circuitLastUpdated) {
                    circuitLastUpdated.textContent = data.lastRefreshed ? new Date(data.lastRefreshed).toLocaleString() : new Date().toLocaleString();
                }

                // Update summary metrics
                const stats = data.stats || {};
                const statActive = document.getElementById('statTotalActive');
                const statFlipping = document.getElementById('statFlippingThisWeek');
                const statMb = document.getElementById('statMainboardCount');
                const statSme = document.getElementById('statSmeCount');
                const countBadge = document.getElementById('circuitCountNum');

                if (statActive) statActive.textContent = stats.totalActive || circuitAllResults.length;
                if (statFlipping) statFlipping.textContent = stats.flippingThisWeek || 0;
                if (statMb) statMb.textContent = stats.mainboardCount || 0;
                if (statSme) statSme.textContent = stats.smeCount || 0;
                if (countBadge) countBadge.textContent = circuitAllResults.length;

                applyCircuitFilter();
            } else {
                if (circuitNoData) circuitNoData.classList.remove('hidden');
            }
        } catch (e) {
            console.error('[Circuit Filter] Error:', e);
            if (circuitLoading) circuitLoading.classList.add('hidden');
            if (circuitNoData) {
                circuitNoData.classList.remove('hidden');
                circuitNoData.innerHTML = '<p style="color:var(--danger)">Error loading circuit filter data. Please retry.</p>';
            }
        } finally {
            if (force && refreshCircuitBtn) {
                refreshCircuitBtn.disabled = false;
                refreshCircuitBtn.innerHTML = originalRefreshHtml;
            }
        }
    }

    function applyCircuitFilter() {
        const query = (circuitSearchInput ? circuitSearchInput.value : '').toLowerCase().trim();

        let filtered = circuitAllResults.filter(item => {
            // Text search
            if (query) {
                const matchName = (item.companyName || '').toLowerCase().includes(query);
                const matchExch = (item.exchange || '').toLowerCase().includes(query);
                const matchType = (item.issueType || '').toLowerCase().includes(query);
                if (!matchName && !matchExch && !matchType) return false;
            }

            // Type / Status segment filter
            if (circuitFilterType === 'imminent') {
                return item.daysRemaining <= 3 && !item.isUpcomingListing;
            } else if (circuitFilterType === 'upcoming') {
                return item.isUpcomingListing;
            } else if (circuitFilterType === 'Mainboard') {
                return item.issueType === 'Mainboard';
            } else if (circuitFilterType === 'SME') {
                return item.issueType && item.issueType.includes('SME');
            }
            return true;
        });

        // Sort
        filtered.sort((a, b) => {
            if (circuitSortMode === 'name') {
                return (a.companyName || '').localeCompare(b.companyName || '');
            } else if (circuitSortMode === 'remaining') {
                return a.daysRemaining - b.daysRemaining;
            } else {
                // circuitDate ascending
                return new Date(a.circuit20Date) - new Date(b.circuit20Date);
            }
        });

        const circuitNoData = document.getElementById('circuitNoData');
        if (!filtered.length) {
            if (circuitNoData) {
                circuitNoData.classList.remove('hidden');
                circuitNoData.innerHTML = query
                    ? `<p>No IPOs matching "<strong>${query}</strong>" in the 10-trading-day window.</p>`
                    : '<p>No IPOs currently in the 10-trading-day window.</p>';
            }
            const circuitTableBody = document.getElementById('circuitTableBody');
            if (circuitTableBody) circuitTableBody.innerHTML = '';
        } else {
            if (circuitNoData) circuitNoData.classList.add('hidden');
            renderCircuitTable(filtered);
        }
    }

    function renderCircuitTable(items) {
        const tbody = document.getElementById('circuitTableBody');
        if (!tbody) return;
        tbody.innerHTML = '';

        items.forEach(item => {
            const row = document.createElement('tr');

            const isSME = item.issueType && item.issueType.includes('SME');
            const typeBadge = isSME
                ? '<span class="badge badge-sme" style="font-size:10.5px; padding:2px 7px;">SME</span>'
                : '<span class="badge badge-main" style="font-size:10.5px; padding:2px 7px;">Mainboard</span>';

            const exchBadge = `<span style="font-size:11px; font-weight:600; color:var(--text-muted);">${item.exchange || 'BSE, NSE'}</span>`;

            // Listing Date Cell
            const listDateStr = formatDateSimple(item.listingDate);
            const isUpcoming = item.isUpcomingListing;
            const listDateHtml = `
                <div style="display:flex; flex-direction:column; gap:2px;">
                    <span style="font-weight:600; color:var(--text);">${listDateStr}</span>
                    <span style="font-size:11px; color:${isUpcoming ? '#3b82f6' : 'var(--text-muted)'}; font-weight:500;">
                        ${isUpcoming ? '📅 Upcoming Listing' : `Listed ${item.daysCompleted} trading day${item.daysCompleted === 1 ? '' : 's'} ago`}
                    </span>
                </div>
            `;

            // Progress Bar Cell
            let fillClass = 'circuit-progress-fill';
            let badgeClass = 'circuit-badge circuit-badge-active';
            let badgeText = `Day ${item.daysCompleted} of 10`;

            if (isUpcoming) {
                fillClass += ' upcoming';
                badgeClass = 'circuit-badge circuit-badge-upcoming';
                badgeText = 'Upcoming';
            } else if (item.isDay10Complete || item.daysRemaining === 0) {
                fillClass += ' imminent';
                badgeClass = 'circuit-badge circuit-badge-imminent';
                badgeText = item.isTodayCircuitFlip ? '⚡ 20% Ckt Today' : '⚡ Day 10 Complete';
            } else if (item.daysRemaining <= 3) {
                fillClass += ' imminent';
                badgeClass = 'circuit-badge circuit-badge-imminent';
                badgeText = `⚡ ${item.daysRemaining} Day${item.daysRemaining === 1 ? '' : 's'} Left`;
            }

            const progressHtml = `
                <div class="circuit-progress-container">
                    <div class="circuit-progress-header">
                        <span class="${badgeClass}">${badgeText}</span>
                        <span style="color:var(--text-muted); font-size:11px;">${item.progressPct}%</span>
                    </div>
                    <div class="circuit-progress-bar">
                        <div class="${fillClass}" style="width:${Math.max(4, item.progressPct)}%;"></div>
                    </div>
                </div>
            `;

            // 10th Trading Day
            const day10Str = formatDateWithDay(item.tenthTradingDay);
            const day10Html = `
                <div style="display:flex; flex-direction:column; gap:2px;">
                    <span style="font-weight:600; color:var(--text);">${day10Str}</span>
                    <span style="font-size:10.5px; color:var(--text-muted);">Day 10 Conclusion</span>
                </div>
            `;

            // 20% Circuit Effective Date (Day 11 - Next Working Day)
            const circuit20Str = formatDateWithDay(item.circuit20Date);
            const isImminent = item.daysRemaining <= 3 && !isUpcoming;
            const circuit20Html = `
                <div class="circuit-effective-pill">
                    <span class="circuit-flip-date" style="${isImminent ? 'color:#047857; font-weight:800;' : ''}">
                        ${isImminent ? '🔥 ' : '🎯 '}${circuit20Str}
                    </span>
                    <span class="circuit-flip-note" style="${isImminent ? 'color:#059669; font-weight:700;' : ''}">
                        ${isImminent ? '⚡ Relaxes to 20% Limit!' : 'Next Working Day (20% Limit)'}
                    </span>
                </div>
            `;

            // Issue Price / CMP Cell
            let priceHtml = '';
            if (item.issuePrice) {
                priceHtml = `
                    <div style="display:flex; flex-direction:column; gap:2px;">
                        <span style="font-weight:700; color:var(--text);">₹${item.issuePrice}</span>
                        ${item.lotSize ? `<span style="font-size:10.5px; color:var(--text-muted);">Lot: ${item.lotSize} shs</span>` : ''}
                    </div>
                `;
            } else {
                priceHtml = '<span class="text-muted">--</span>';
            }

            row.innerHTML = `
                <td>
                    <div style="display:flex; flex-direction:column; gap:4px;">
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            <span style="font-weight:700; color:var(--text); font-size:13.5px;">${item.companyName}</span>
                            ${typeBadge}
                        </div>
                        <div>${exchBadge}</div>
                    </div>
                </td>
                <td>${listDateHtml}</td>
                <td>${progressHtml}</td>
                <td>${day10Html}</td>
                <td>${circuit20Html}</td>
                <td>${priceHtml}</td>
            `;

            tbody.appendChild(row);
        });
    }


    function renderUpcomingIPOs() {
        if (!upcomingList) return;
        upcomingList.innerHTML = '';

        if (allCompanies.length === 0) {
            upcomingList.innerHTML = '<div class="no-data"><p>No data loaded yet. Click <strong>Refresh</strong>.</p></div>';
            return;
        }

        const toISTDateStr = (val) => {
            if (!val) return null;
            if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return val.trim();
            const d = new Date(val);
            const ms = d.getTime();
            if (isNaN(ms)) return null;
            const ist = new Date(ms + 330 * 60 * 1000);
            return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
        };

        const now = new Date();
        const todayStr = toISTDateStr(now);
        const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const yesterdayStr = toISTDateStr(yesterdayDate);

        // Get all IPOs that are currently open, opening soon, or haven't listed yet (with 24h listing grace)
        const allUpcomingIPOs = allCompanies.filter(c => {
            if (c.companyName && c.companyName.toLowerCase().includes('invit')) return false;
            const lStr = toISTDateStr(c.listingDate);
            const cStr = toISTDateStr(c.closeDate);
            const oStr = toISTDateStr(c.openDate);
            const aStr = toISTDateStr(c.allotmentDate ? (c.allotmentDate.original || c.allotmentDate.adjusted) : null);

            if (cStr && cStr >= todayStr) return true;
            if (lStr) return lStr >= yesterdayStr;
            if (aStr) return aStr >= yesterdayStr;
            if (oStr) return oStr >= todayStr;
            return true;
        });

        // Classify each IPO: "open" = subscription currently active, "upcoming" = not yet open (or closed awaiting listing)
        allUpcomingIPOs.forEach(ipo => {
            let isOpen = false;
            const openStr = toISTDateStr(ipo.openDate);
            const closeStr = toISTDateStr(ipo.closeDate);
            const listStr = toISTDateStr(ipo.listingDate);

            if (openStr && closeStr) {
                isOpen = todayStr >= openStr && todayStr <= closeStr;
            } else if (openStr) {
                isOpen = todayStr >= openStr && (!listStr || todayStr < listStr);
            } else {
                // Fallback heuristic only when openDate/closeDate are unavailable
                const allotStr = toISTDateStr(ipo.allotmentDate ? (ipo.allotmentDate.original || ipo.allotmentDate.adjusted) : null);
                if (allotStr) {
                    const daysToAllot = Math.round((new Date(`${allotStr}T00:00:00Z`) - new Date(`${todayStr}T00:00:00Z`)) / (1000 * 60 * 60 * 24));
                    if (daysToAllot >= 0 && daysToAllot <= 7) {
                        isOpen = true;
                    }
                }
            }
            ipo._ipoStatus = isOpen ? 'open' : 'upcoming';
            ipo._openStr = openStr;
            ipo._closeStr = closeStr;
            ipo._listStr = listStr;
        });

        // Count each category
        const openCount = allUpcomingIPOs.filter(i => i._ipoStatus === 'open').length;
        const upcomingCount = allUpcomingIPOs.filter(i => i._ipoStatus === 'upcoming').length;

        // Update badge counts in the filter checkboxes
        const countUpEl = document.getElementById('filterUpcomingCount');
        const countOpenEl = document.getElementById('filterOpenCount');
        if (countUpEl) countUpEl.textContent = upcomingCount;
        if (countOpenEl) countOpenEl.textContent = openCount;

        // Apply checkbox filters
        const showUpcoming = document.getElementById('filterUpcoming')?.checked ?? true;
        const showOpen = document.getElementById('filterOpen')?.checked ?? true;

        const upcomingIPOs = allUpcomingIPOs.filter(ipo => {
            if (ipo._ipoStatus === 'open' && !showOpen) return false;
            if (ipo._ipoStatus === 'upcoming' && !showUpcoming) return false;
            return true;
        });

        // Sort: OPEN IPOs first (closing soonest first), then UPCOMING (earliest open/listing first, undated last)
        upcomingIPOs.sort((a, b) => {
            if (a._ipoStatus !== b._ipoStatus) {
                return a._ipoStatus === 'open' ? -1 : 1;
            }
            const dateA = a._ipoStatus === 'open'
                ? (a._closeStr || a._listStr || '9999-12-31')
                : (a._openStr || a._listStr || toISTDateStr(a.allotmentDate?.original || a.allotmentDate?.adjusted) || '9999-12-31');
            const dateB = b._ipoStatus === 'open'
                ? (b._closeStr || b._listStr || '9999-12-31')
                : (b._openStr || b._listStr || toISTDateStr(b.allotmentDate?.original || b.allotmentDate?.adjusted) || '9999-12-31');
            if (dateA !== dateB) return dateA.localeCompare(dateB);
            return (a.companyName || '').localeCompare(b.companyName || '');
        });

        if (upcomingIPOs.length === 0) {
            const msg = (!showUpcoming && !showOpen) 
                ? 'No filters selected. Check at least one filter above.'
                : 'No IPOs match the selected filters.';
            upcomingList.innerHTML = `<div class="no-data"><p>${msg}</p></div>`;
            return;
        }

        const fmtDate = (obj) => {
            if (!obj) return 'TBD';
            const finalStr = obj.adjusted || obj.original;
            if (!finalStr) return 'TBD';
            let formatted = formatDateSimple(finalStr);
            if (obj.adjusted) formatted += '*';
            return formatted;
        };

        const flexContainer = document.createElement('div');
        flexContainer.style.display = 'flex';
        flexContainer.style.gap = '20px';
        flexContainer.style.alignItems = 'flex-start';
        flexContainer.style.flexWrap = 'wrap';
        flexContainer.style.width = '100%';
        flexContainer.style.maxWidth = '100%';
        flexContainer.style.boxSizing = 'border-box';

        const mainboardCol = document.createElement('div');
        mainboardCol.style.flex = '1 1 400px';
        mainboardCol.style.minWidth = '0';
        mainboardCol.style.maxWidth = '100%';
        mainboardCol.style.overflow = 'hidden';
        const mainboardGrid = document.createElement('div');
        mainboardGrid.className = 'grid';
        mainboardGrid.style.gridTemplateColumns = '1fr';
        mainboardGrid.style.width = '100%';
        mainboardGrid.style.minWidth = '0';
        const mainboardTitle = document.createElement('h3');
        mainboardTitle.innerHTML = 'Mainboard';
        mainboardTitle.style.marginBottom = '10px';
        mainboardCol.appendChild(mainboardTitle);
        mainboardCol.appendChild(mainboardGrid);

        const smeCol = document.createElement('div');
        smeCol.style.flex = '1 1 400px';
        smeCol.style.minWidth = '0';
        smeCol.style.maxWidth = '100%';
        smeCol.style.overflow = 'hidden';
        const smeGrid = document.createElement('div');
        smeGrid.className = 'grid';
        smeGrid.style.gridTemplateColumns = '1fr';
        smeGrid.style.width = '100%';
        smeGrid.style.minWidth = '0';
        const smeTitle = document.createElement('h3');
        smeTitle.innerHTML = 'SME';
        smeTitle.style.marginBottom = '10px';
        smeCol.appendChild(smeTitle);
        smeCol.appendChild(smeGrid);

        flexContainer.appendChild(mainboardCol);
        flexContainer.appendChild(smeCol);

        upcomingIPOs.forEach(ipo => {
            const card = document.createElement('div');
            card.className = 'card open';
            card.dataset.board = ipo.issueType === 'SME' ? 'sme' : 'mainboard';

            const toLk = (n) => (n !== null && n !== undefined && !isNaN(n)) ? (n / 100000).toFixed(2) + 'lk' : '0.00lk';
            const cleanPriceBand = (ipo.priceBand && !/^₹?\s*0(\s*[–\-]\s*0)?$/.test(ipo.priceBand.trim())) ? ipo.priceBand : null;
            const price = cleanPriceBand || (ipo.issuePrice ? `₹${ipo.issuePrice}` : 'TBD');
            const exc = ipo.exchange ? ` (${ipo.exchange})` : '';

            const isSME = (ipo.issueType && ipo.issueType.toLowerCase().includes('sme')) || (card.dataset.board === 'sme');
            const isFixedPrice = ipo.pricingType === 'Fixed Price' || 
                (isSME && ipo.pricingType !== 'Book Built' &&
                 ipo.priceBand && !ipo.priceBand.includes('–') && !ipo.priceBand.includes('-') && !ipo.priceBand.includes('to') &&
                 (!ipo.anchorInvestors || ipo.anchorInvestors.length === 0) && 
                 (!ipo.anchorShares || ipo.anchorShares === 0) && 
                 (!ipo.anchor30 || !ipo.anchor30.original));

            let ancNum = ipo.anchorShares || 0;
            const anchorRatio = isSME ? 0.2847 : 0.30;
            if (ancNum === 0 && !isFixedPrice && ipo.totalShares > 0) {
                ancNum = Math.round(ipo.totalShares * anchorRatio);
            }

            let sharesStr = '';
            if (ipo.totalShares) {
                const pubNum = Math.max(0, ipo.totalShares - ancNum);
                if (ancNum > 0 && !isFixedPrice) {
                    sharesStr = `${toLk(ancNum)} anc., ${toLk(pubNum)} pub.`;
                } else {
                    sharesStr = `${toLk(ipo.totalShares)} shares`;
                }
            } else if (ipo.issueSizeCr) {
                sharesStr = `₹${Number(ipo.issueSizeCr).toFixed(1)} Cr`;
            } else {
                sharesStr = 'TBD';
            }

            // Anchors HTML
            let anchorsHtml = '';
            let anchorSummaryText = '';
            if (isFixedPrice) {
                anchorSummaryText = 'Anchor Investors (0)';
                anchorsHtml = '<span class="empty" style="font-size:0.85rem; color:var(--text-secondary); font-style:italic;">No Anchor quota allocated (Fixed Price IPO structure — 100% split across Retail & HNI)</span>';
            } else if (ipo.anchorInvestors && ipo.anchorInvestors.length > 0) {
                anchorSummaryText = `Anchor Investors (${ipo.anchorInvestors.length})`;
                anchorsHtml = `<div class="chips">` + ipo.anchorInvestors.map(a => {
                    if (!a) return '';
                    if (typeof a === 'string') return `<span>${a}</span>`;
                    const name = a.name || a.investorName || a.investor || 'Anchor Investor';
                    const detail = a.sharesFormatted ? ` (${a.sharesFormatted} shs${a.percent ? `, ${a.percent}%` : ''})` : (a.shares ? ` (${a.shares.toLocaleString('en-IN')} shs)` : '');
                    return `<span>${name}${detail}</span>`;
                }).filter(Boolean).join('') + `</div>`;
            } else {
                anchorSummaryText = ancNum > 0 ? `Anchor Bidding (Quota: ${toLk(ancNum)} shares)` : 'Anchor Investors (0)';
                anchorsHtml = ancNum > 0 
                    ? `<span class="empty" style="font-size:0.85rem; color:var(--text-secondary); font-style:italic;">Anchor allotment disclosed 1 day prior to open. Statutory quota: <strong>${toLk(ancNum)} shares</strong> (${(anchorRatio * 100).toFixed(1)}% of issue).</span>`
                    : '<span class="empty">No anchors yet</span>';
            }

            // Pre-IPO HTML: Special emphasis and open by default for Fixed Price
            let preIpoHtml = '';
            const validPreIpos = getValidPreIpoInvestors(ipo.preIpoInvestors);
            const hasPreIpo = validPreIpos.length > 0;
            let docButtons = [];
            if (ipo.capitalStructureUrl && ipo.capitalStructureUrl.toLowerCase().includes('capital_structure')) {
                docButtons.push(`<a href="${ipo.capitalStructureUrl}" target="_blank" class="doc-btn doc-btn-cap" style="font-size:10.5px; padding:2px 7px; text-decoration:none; display:inline-flex; align-items:center; gap:4px; font-weight:600;"><i class="ph ph-file-text"></i> Capital Structure (PDF)</a>`);
            }
            if (ipo.rhpUrl && isValidRHPUrl(ipo.rhpUrl) && (!ipo.capitalStructureUrl || ipo.capitalStructureUrl !== ipo.rhpUrl)) {
                docButtons.push(`<a href="${ipo.rhpUrl}" target="_blank" class="doc-btn" style="font-size:10.5px; padding:2px 7px; text-decoration:none; display:inline-flex; align-items:center; gap:4px; font-weight:600;"><i class="ph ph-file-pdf"></i> RHP Document</a>`);
            }
            if (ipo.anchorUrl && ipo.anchorUrl.toLowerCase().includes('anchor')) {
                docButtons.push(`<a href="${ipo.anchorUrl}" target="_blank" class="doc-btn" style="font-size:10.5px; padding:2px 7px; text-decoration:none; display:inline-flex; align-items:center; gap:4px; font-weight:600;"><i class="ph ph-anchor"></i> Anchor PDF</a>`);
            }
            const capDocBtn = docButtons.length > 0 ? `<div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">${docButtons.join('')}</div>` : '';

            if (isFixedPrice) {
                const preIpoTable = hasPreIpo 
                    ? `<div class="pre-ipo-table-wrapper">${renderPreIpoTable(validPreIpos, ipo.issuePrice, false, ipo.preIpoWaca || ipo.waca)}</div>`
                    : `<span class="empty" style="font-size:0.85rem; color:var(--text-secondary); font-style:italic;">🛡️ 100% Promoter & Early Associate Held (0 external Pre-IPO round — zero pre-IPO selling overhang).</span>`;

                preIpoHtml = `
                    <div class="pre-ipo-focus-box">
                        <div class="pre-ipo-focus-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
                            <div style="display:flex; align-items:center; gap:6px;">
                                <span class="pre-ipo-focus-tag">Key Focus</span>
                                <span>Pre-IPO Capital Structure & Cost Basis</span>
                            </div>
                            ${capDocBtn}
                        </div>
                        <div class="pre-ipo-focus-hint">
                            Since Fixed Price IPOs have <strong>no Anchor institutional price discovery</strong>, Pre-IPO shareholder acquisition costs and lock-in supply are the primary valuation & supply benchmark.
                        </div>
                        <details open>
                            <summary style="font-weight:700; color:#b45309;">
                                ${hasPreIpo ? `🔥 Pre-IPO Investors & Shareholders (${validPreIpos.length})` : `Pre-IPO Investors (0)`}
                            </summary>
                            <div class="body">${preIpoTable}</div>
                        </details>
                    </div>
                `;
            } else {
                if (hasPreIpo) {
                    const tableHtml = renderPreIpoTable(validPreIpos, ipo.issuePrice, false, ipo.preIpoWaca || ipo.waca);
                    preIpoHtml = `<details open><summary style="display:flex; justify-content:space-between; align-items:center; cursor:pointer;"><span style="font-weight:700; color:#b45309;">🔥 Pre-IPO Investors & Shareholders (${validPreIpos.length})</span> ${capDocBtn}</summary><div class="body"><div class="pre-ipo-table-wrapper">${tableHtml}</div></div></details>`;
                } else {
                    preIpoHtml = `<details><summary style="cursor:pointer;">Pre-IPO Investors (0)</summary><div class="body"><span class="empty" style="font-size:0.85rem; color:var(--text-secondary); font-style:italic;">0 Non-Promoter Pre-IPO Investors (No external Pre-IPO round prior to IPO)</span></div></details>`;
                }
            }

            let peersHtml = '';
            if (ipo.peerComparison && ipo.peerComparison.rows && ipo.peerComparison.rows.length > 0) {
                const pc = ipo.peerComparison;
                const colHeaders = ['Company', 'Face Val', 'Rev', 'EPS', 'P/E', 'RoNW%'];
                const numValCols = pc.rows[0].values.length;
                const useDetected = pc.columns && pc.columns.length >= numValCols;
                const headerCols = useDetected ? pc.columns.slice(0, numValCols) : colHeaders.slice(0, numValCols);
                
                const thCells = `<th>Company</th>` + headerCols.map(h => `<th>${h}</th>`).join('');
                const tbodyRows = pc.rows.map(row => {
                    const valueCells = row.values.map(v => `<td>${v}</td>`).join('');
                    return `<tr><td>${row.name}</td>${valueCells}</tr>`;
                }).join('');
                
                peersHtml = `<details><summary style="cursor:pointer;">Peers</summary><div class="body"><table class="pi"><thead><tr>${thCells}</tr></thead><tbody>${tbodyRows}</tbody></table></div></details>`;
            }

            let mgmtHtml = '';
            if (ipo.managementHighlights && ipo.managementHighlights.length > 0) {
                const lis = ipo.managementHighlights.map(h => {
                    let text = h;
                    let tag = '';
                    if(text.includes(':')) {
                        const parts = text.split(':');
                        tag = `<span class="tag">${parts[0].trim()}</span>`;
                        text = parts.slice(1).join(':').trim();
                    }
                    const ytMatch = h.match(/🎥 Management Interview: "([^"]+)" — Watch: (https:\/\/[^\s]+)/);
                    const ytMatch2 = h.match(/🎥 Management Interview: "([^"]+)"/);
                    if (ytMatch) {
                        return `<li>🎥 <a href="${ytMatch[2]}" target="_blank" rel="noopener noreferrer">${ytMatch[1]}</a> ${tag}</li>`;
                    } else if (ytMatch2 && ipo.managementSourceUrl) {
                        return `<li>🎥 <a href="${ipo.managementSourceUrl}" target="_blank" rel="noopener noreferrer">${ytMatch2[1]}</a> ${tag}</li>`;
                    }
                    return `<li>${text} ${tag}</li>`;
                }).join('');
                mgmtHtml = `<details open><summary style="cursor:pointer;">Top pointers & Guidance</summary><div class="body"><ul class="flags">${lis}</ul></div></details>`;
            }

            const badgeBoardClass = ipo.issueType === 'SME' ? 'b-board' : 'b-board';
            const badgeBoardText = ipo.issueType === 'SME' ? 'SME' : 'Mainboard';
            const priceBadge = isFixedPrice 
                ? `<span class="badge b-fixed-price"><i class="ph ph-tag"></i> FIXED PRICE (NO ANCHORS)</span>`
                : `<span class="badge b-book-built">BOOK BUILT</span>`;

            let docsHtml = '';
            const docLinks = [];
            if (ipo.capitalStructureUrl && ipo.capitalStructureUrl.toLowerCase().includes('capital_structure')) {
                docLinks.push(`<a href="${ipo.capitalStructureUrl}" target="_blank" class="doc-btn doc-btn-cap"><i class="ph ph-file-text"></i> Capital Structure (PDF)</a>`);
            }
            if (ipo.rhpUrl && isValidRHPUrl(ipo.rhpUrl)) {
                docLinks.push(`<a href="${ipo.rhpUrl}" target="_blank" class="doc-btn"><i class="ph ph-file-pdf"></i> RHP</a>`);
            }
            if (ipo.anchorUrl && !isFixedPrice) {
                docLinks.push(`<a href="${ipo.anchorUrl}" target="_blank" class="doc-btn"><i class="ph ph-anchor"></i> Anchor Doc</a>`);
            }
            if (docLinks.length > 0) {
                docsHtml = `<div class="card-doc-links">${docLinks.join('')}</div>`;
            }

            const anchor30Text = isFixedPrice ? '<span style="color:var(--text-secondary);font-size:12px;">None (Fixed Price)</span>' : fmtDate(ipo.anchor30);
            const anchor90Text = isFixedPrice ? '<span style="color:var(--text-secondary);font-size:12px;">None (Fixed Price)</span>' : fmtDate(ipo.anchor90);

            const lotText = ipo.lotSize ? `${ipo.lotSize} shs` : null;
            const listingDateText = ipo._listStr ? formatDateSimple(ipo._listStr) : (ipo.listingDate ? formatDateSimple(ipo.listingDate) : (ipo.allotmentDate && (ipo.allotmentDate.original || ipo.allotmentDate.adjusted) ? fmtDate(ipo.allotmentDate) : null));
            const windowText = (ipo._openStr && ipo._closeStr)
                ? `<div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">📅 Bidding: <strong>${formatDateSimple(ipo._openStr)} – ${formatDateSimple(ipo._closeStr)}</strong></div>`
                : (ipo._openStr ? `<div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">📅 Opens: <strong>${formatDateSimple(ipo._openStr)}</strong></div>` : '');
            const hasAnchors = ipo.anchorInvestors && ipo.anchorInvestors.length > 0;
            const anchorDetailsTag = hasAnchors ? '<details open>' : '<details>';

            card.innerHTML = `
                <div class="ctop">
                    <div><div class="cname">${ipo.companyName}</div><div class="csector">${ipo.sector || 'Sector N/A'}${exc}</div>${windowText}</div>
                    <div class="badges">
                        ${ipo._ipoStatus === 'open' 
                            ? '<span class="badge b-open">🟢 OPEN</span>' 
                            : '<span class="badge" style="background:#6366f1; color:white;">🕐 UPCOMING</span>'}
                        <div style="display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
                            ${priceBadge}
                            <span class="badge ${badgeBoardClass}">${badgeBoardText}</span>
                        </div>
                    </div>
                </div>
                <div class="facts">
                    <div><span class="k">Price Band</span><span class="v" style="color:var(--primary);font-weight:700;">${price}</span></div>
                    <div><span class="k">Issue Size</span><span class="v">${sharesStr}</span></div>
                    <div><span class="k">Anchor 30-d</span><span class="v">${anchor30Text}</span></div>
                    <div><span class="k">Anchor 90-d</span><span class="v">${anchor90Text}</span></div>
                    <div><span class="k">Lot Size</span><span class="v">${lotText || '—'}</span></div>
                    <div><span class="k">Listing</span><span class="v">${listingDateText || 'TBD'}</span></div>
                </div>
                
                ${mgmtHtml}
                ${anchorDetailsTag}<summary style="font-weight:700; color:var(--primary); cursor:pointer;">${anchorSummaryText}</summary><div class="body">${anchorsHtml}</div></details>
                ${preIpoHtml}
                ${peersHtml}
                ${docsHtml}
            `;
            
            if (ipo.issueType === 'SME') {
                smeGrid.appendChild(card);
            } else {
                mainboardGrid.appendChild(card);
            }
        });

        upcomingList.appendChild(flexContainer);
    }

});
