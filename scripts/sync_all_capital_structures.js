const fs = require('fs');
const path = require('path');
const { scrapeDetailPage, extractFromCapitalStructure, scrapeHomepageIndex } = require('../capital-structure-scraper');

function normalizeClean(name) {
    if (!name) return '';
    return name
        .toLowerCase()
        .replace(/\s*\([^)]*\)/g, ' ')
        .replace(/\b(ltd|limited|co|company|corp|corporation|india|pvt|private|enterprises|industries)\b/gi, ' ')
        .replace(/[^a-z0-9]/g, '')
        .trim();
}

function matchesCompany(nameA, nameB) {
    if (!nameA || !nameB) return false;
    const a = normalizeClean(nameA);
    const b = normalizeClean(nameB);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length >= 5 && b.length >= 5) {
        if (a.includes(b) || b.includes(a)) return true;
    }
    return false;
}

async function syncAllCapitalStructures(options = {}) {
    const { forceHomepage = false, extractPreIpo = false, scrapeDetails = false } = options;
    console.log('=== Starting Enhanced IPO Premium Capital Structure Sync ===');
    
    const csCachePath = path.join(__dirname, '..', 'data', 'capital-structure-cache.json');
    const ipoCachePath = path.join(__dirname, '..', 'data', 'ipopremium-cache.json');
    const unlockPath = path.join(__dirname, '..', 'data', 'unlock-data.json');

    const csCache = fs.existsSync(csCachePath) ? JSON.parse(fs.readFileSync(csCachePath, 'utf8')) : {};
    let ipoCache = fs.existsSync(ipoCachePath) ? JSON.parse(fs.readFileSync(ipoCachePath, 'utf8')) : { companies: {} };
    if (!ipoCache.companies) ipoCache.companies = {};
    const unlockDb = JSON.parse(fs.readFileSync(unlockPath, 'utf8'));

    // Step 1: Check homepage if forceHomepage or if cache is older than 15 mins
    const shouldCheckHomepage = forceHomepage || !ipoCache.lastUpdated || (Date.now() - new Date(ipoCache.lastUpdated).getTime() > 15 * 60 * 1000);
    if (shouldCheckHomepage) {
        try {
            console.log('[Sync] Checking IPO Premium homepage index...');
            const freshCache = await scrapeHomepageIndex();
            if (freshCache && freshCache.companies) {
                ipoCache = freshCache;
            }
        } catch (e) {
            console.warn('[Sync] Could not scrape homepage index:', e.message);
        }
    }

    // Step 2: Merge any items from ipoCache into csCache
    for (const [key, item] of Object.entries(ipoCache.companies || {})) {
        if (!csCache[key]) {
            csCache[key] = {
                companyName: item.name || key,
                id: item.id,
                slug: item.slug,
                detailUrl: item.detailUrl,
                capitalStructureUrl: item.capitalStructureUrl || null,
                anchorPdfUrl: item.anchorPdfUrl || null,
                rhpUrl: item.rhpUrl || null,
                updatedAt: new Date().toISOString()
            };
        } else {
            if (!csCache[key].detailUrl && item.detailUrl) csCache[key].detailUrl = item.detailUrl;
            if (!csCache[key].capitalStructureUrl && item.capitalStructureUrl) csCache[key].capitalStructureUrl = item.capitalStructureUrl;
            if (!csCache[key].anchorPdfUrl && item.anchorPdfUrl) csCache[key].anchorPdfUrl = item.anchorPdfUrl;
            if (!csCache[key].rhpUrl && item.rhpUrl) csCache[key].rhpUrl = item.rhpUrl;
        }
    }

    // Step 3: Find items that need detail page scraping (if scrapeDetails is true)
    let newFoundCount = 0;
    if (scrapeDetails) {
        const entries = Object.entries(csCache);
        const ONE_DAY = 24 * 60 * 60 * 1000;
        const needScraping = entries.filter(([, v]) => {
            if (!v.detailUrl) return false;
            if (v.capitalStructureUrl && v.priceBand && v.allotmentDate) return false;
            if (v.lastScrapedAt && (Date.now() - v.lastScrapedAt < ONE_DAY)) return false;
            return true;
        });

        console.log(`[Sync] ${needScraping.length} IPOs in cache need detail page scraping. Scanning...`);

        for (const [key, item] of needScraping) {
            try {
                console.log(`[Sync] Scraping detail page for: ${item.companyName || key} (${item.detailUrl})`);
                item.lastScrapedAt = Date.now();
                const res = await scrapeDetailPage(item.detailUrl);
                let changed = false;

                if (res) {
                    if (res.capitalStructureUrl && res.capitalStructureUrl !== item.capitalStructureUrl) {
                        item.capitalStructureUrl = res.capitalStructureUrl;
                        changed = true;
                        newFoundCount++;
                        console.log(`  🔗 Found Capital Structure: ${res.capitalStructureUrl}`);
                    }
                    if (res.anchorPdfUrl && res.anchorPdfUrl !== item.anchorPdfUrl) {
                        item.anchorPdfUrl = res.anchorPdfUrl;
                        changed = true;
                        console.log(`  ⚓ Found Anchor PDF: ${res.anchorPdfUrl}`);
                    }
                    if (res.rhpUrl && res.rhpUrl !== item.rhpUrl) {
                        item.rhpUrl = res.rhpUrl;
                        changed = true;
                        console.log(`  📄 Found RHP PDF: ${res.rhpUrl}`);
                    }
                    if (res.priceBand) { item.priceBand = res.priceBand; changed = true; }
                    if (res.issuePrice) { item.issuePrice = res.issuePrice; changed = true; }
                    if (res.lotSize) { item.lotSize = res.lotSize; changed = true; }
                    if (res.totalShares) { item.totalShares = res.totalShares; changed = true; }
                    if (res.openDate) { item.openDate = res.openDate; changed = true; }
                    if (res.closeDate) { item.closeDate = res.closeDate; changed = true; }
                    if (res.allotmentDate) { item.allotmentDate = res.allotmentDate; changed = true; }
                    if (res.listingDate) { item.listingDate = res.listingDate; changed = true; }
                }

                item.updatedAt = new Date().toISOString();
                csCache[key] = item;
                if (ipoCache.companies[key]) {
                    Object.assign(ipoCache.companies[key], item);
                }

                await new Promise(r => setTimeout(r, 600));
            } catch (e) {
                console.warn(`[Sync] Error scraping ${key}: ${e.message}`);
            }
        }
    }

    // Step 4: Sync all capital structure links, RHPs, and anchors into unlockDb
    console.log('[Sync] Syncing documents and pre-IPO data into unlock-data.json...');
    let dbUpdatedCount = 0;

    for (const [key, item] of Object.entries(csCache)) {
        const candidateName = item.companyName || item.name || key;
        let match = unlockDb.companies.find(c => matchesCompany(c.companyName, candidateName));

        // If company does not exist in unlockDb at all, add it as a new upcoming company!
        if (!match) {
            console.log(`[Sync] 🆕 Discovered new upcoming company not in DB: "${candidateName}"`);
            const isSme = (item.issueType && item.issueType.toUpperCase().includes('SME')) || 
                          (item.slug && item.slug.includes('sme')) || 
                          (item.capitalStructureUrl && item.capitalStructureUrl.includes('sme')) || 
                          (item.rhpUrl && item.rhpUrl.includes('sme')) || 
                          (item.lotSize && Number(item.lotSize) >= 200);
            match = {
                companyName: candidateName.includes('Ltd') ? candidateName : `${candidateName} Ltd.`,
                issueType: isSme ? 'SME' : 'Mainboard',
                exchange: isSme ? 'BSE SME' : 'BSE, NSE',
                allotmentDate: item.allotmentDate ? { original: item.allotmentDate, adjusted: item.allotmentDate, isAdjusted: false } : null,
                chittorgarhUrl: null,
                issuePrice: item.issuePrice || null,
                priceBand: item.priceBand || null,
                lotSize: item.lotSize || undefined,
                openDate: item.openDate || null,
                closeDate: item.closeDate || null,
                listingDate: item.listingDate || null,
                anchor30: null,
                anchor90: null,
                preIPO: null,
                anchorInvestors: [],
                anchorShares: 0,
                totalShares: item.totalShares || 0,
                rhpUrl: item.rhpUrl || null,
                capitalStructureUrl: item.capitalStructureUrl || null,
                anchorUrl: item.anchorPdfUrl || null,
                preIpoInvestors: []
            };
            unlockDb.companies.unshift(match);
            dbUpdatedCount++;
        }

        let docChanged = false;
        if (item.capitalStructureUrl && match.capitalStructureUrl !== item.capitalStructureUrl) {
            match.capitalStructureUrl = item.capitalStructureUrl;
            docChanged = true;
            console.log(`  🔗 Updated Capital Structure for "${match.companyName}": ${item.capitalStructureUrl}`);
        }
        if (item.anchorPdfUrl && !match.anchorUrl) {
            match.anchorUrl = item.anchorPdfUrl;
            docChanged = true;
        }
        if (item.rhpUrl && (!match.rhpUrl || match.rhpUrl.includes('bseindia'))) {
            match.rhpUrl = item.rhpUrl;
            docChanged = true;
        }
        if (item.priceBand && match.priceBand !== item.priceBand) {
            match.priceBand = item.priceBand;
            docChanged = true;
        }
        if (item.issuePrice && match.issuePrice !== item.issuePrice) {
            match.issuePrice = item.issuePrice;
            docChanged = true;
        }
        if (item.lotSize && match.lotSize !== item.lotSize) {
            match.lotSize = item.lotSize;
            docChanged = true;
        }
        if (item.allotmentDate && (!match.allotmentDate || !match.allotmentDate.original)) {
            match.allotmentDate = {
                original: item.allotmentDate,
                adjusted: item.allotmentDate,
                isAdjusted: false
            };
            docChanged = true;
        }
        if (item.listingDate && !match.listingDate) {
            match.listingDate = item.listingDate;
            docChanged = true;
        }
        if (item.openDate && !match.openDate) {
            match.openDate = item.openDate;
            docChanged = true;
        }
        if (item.closeDate && !match.closeDate) {
            match.closeDate = item.closeDate;
            docChanged = true;
        }
        if (item.totalShares && (!match.totalShares || match.totalShares === 0)) {
            match.totalShares = item.totalShares;
            docChanged = true;
        }

        // Step 5: Extract Pre-IPO investors if missing and Capital Structure or RHP PDF URL exists
        const targetPreIpoDoc = (match.capitalStructureUrl && match.capitalStructureUrl.toLowerCase().includes('capital_structure'))
            ? match.capitalStructureUrl
            : (match.rhpUrl && match.rhpUrl.toLowerCase().includes('.pdf') ? match.rhpUrl : null);
        if (extractPreIpo && targetPreIpoDoc) {
            const hasPreIpo = Array.isArray(match.preIpoInvestors) && match.preIpoInvestors.length > 0;
            if (!hasPreIpo && !match.preIpoChecked) {
                match.preIpoChecked = true;
                docChanged = true;
                console.log(`[Sync] Extracting pre-IPO investors for "${match.companyName}" from ${targetPreIpoDoc}...`);
                try {
                    const extRes = await extractFromCapitalStructure(match.companyName, targetPreIpoDoc);
                    if (extRes && Array.isArray(extRes.preIpoInvestors) && extRes.preIpoInvestors.length > 0) {
                        match.preIpoInvestors = extRes.preIpoInvestors;
                        if (extRes.waca) match.preIpoWaca = extRes.waca;
                        if (extRes.peerComparison) match.peerComparison = extRes.peerComparison;
                        console.log(`  ✅ Extracted ${extRes.preIpoInvestors.length} pre-IPO investors for "${match.companyName}" (WACA: ${extRes.waca})`);
                    }
                } catch (err) {
                    console.warn(`  Extraction error for "${match.companyName}": ${err.message}`);
                }
            }
        }

        if (docChanged) dbUpdatedCount++;
    }

    // Step 6: Persist everything to disk
    const nowIso = new Date().toISOString();
    unlockDb.lastUpdated = nowIso;
    fs.writeFileSync(unlockPath, JSON.stringify(unlockDb, null, 2), 'utf8');
    fs.writeFileSync(csCachePath, JSON.stringify(csCache, null, 2), 'utf8');
    fs.writeFileSync(ipoCachePath, JSON.stringify(ipoCache, null, 2), 'utf8');

    console.log(`\n=== Sync Complete! Newly found CS PDFs: ${newFoundCount}, DB records updated/added: ${dbUpdatedCount} ===`);
    return {
        newFoundCount,
        dbUpdatedCount,
        totalCompanies: unlockDb.companies.length
    };
}

if (require.main === module) {
    syncAllCapitalStructures({ forceHomepage: false, extractPreIpo: true })
        .catch(e => console.error(e));
}

module.exports = { syncAllCapitalStructures, normalizeClean, matchesCompany };
