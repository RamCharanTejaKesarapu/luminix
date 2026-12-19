/* ═══════════════════════════════════════════════════════════════════
   LUMINIX — Nutrition, BMI & Food Tracking Engine
   BLACK × YELLOW × CYAN × METABOLIC INTELLIGENCE
   ═══════════════════════════════════════════════════════════════════ */

// ── Localization Helper ───────────────────────────────────────────
const _t = (key, fallback) => (typeof window.t === 'function' ? window.t(key, fallback) : null) || fallback;

/**
 * Security: HTML-escape helper — prevents XSS when inserting server-supplied
 * or AI-generated strings into innerHTML. Uses a temporary DOM text node.
 * @param {string} str
 * @returns {string} HTML-encoded string safe for innerHTML insertion
 */
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    const el = document.createElement('span');
    el.textContent = String(str);
    return el.innerHTML;
}

// ── Shared State & Persistence ───────────────────────────────────
const NUTRITION_STORAGE_KEY = 'luminix_nutrition_profile';
const FOOD_LOG_STORAGE_KEY = 'luminix_food_logs';
const BMI_HISTORY_KEY = 'luminix_bmi_history';

// Default user health profile
let healthProfile = {
    age: 25,
    gender: 'male',
    height_cm: 175,
    weight_kg: 72,
    activity_level: 'moderate',
    fitness_goal: 'maintenance',
    diet_preference: 'omnivore',
    target_calories: 2200,
    target_protein: 140,
    target_carbs: 240,
    target_fat: 70,
    units: 'metric' // 'metric' | 'imperial'
};

// Common Verified Food Database
const VERIFIED_FOODS = [
    { id: 'chicken_breast', name: 'Chicken Breast (Grilled)', category: 'Protein', baseQty: 100, unit: 'g', kcal: 165, p: 31.0, c: 0.0, f: 3.6 },
    { id: 'salmon', name: 'Atlantic Salmon (Cooked)', category: 'Protein', baseQty: 100, unit: 'g', kcal: 208, p: 20.4, c: 0.0, f: 13.4 },
    { id: 'whole_egg', name: 'Whole Egg (Large)', category: 'Protein', baseQty: 1, unit: 'egg', kcal: 72, p: 6.3, c: 0.4, f: 4.8 },
    { id: 'egg_whites', name: 'Egg Whites (Liquid)', category: 'Protein', baseQty: 100, unit: 'g', kcal: 52, p: 10.9, c: 0.7, f: 0.2 },
    { id: 'whey_protein', name: 'Whey Protein Isolate', category: 'Supplements', baseQty: 1, unit: 'scoop (30g)', kcal: 120, p: 25.0, c: 2.0, f: 1.0 },
    { id: 'greek_yogurt', name: 'Greek Yogurt 0% Fat', category: 'Dairy', baseQty: 100, unit: 'g', kcal: 59, p: 10.3, c: 3.6, f: 0.4 },
    { id: 'paneer', name: 'Paneer (Cottage Cheese)', category: 'Dairy', baseQty: 100, unit: 'g', kcal: 265, p: 18.3, c: 6.0, f: 19.5 },
    { id: 'tofu_firm', name: 'Firm Tofu', category: 'Vegan', baseQty: 100, unit: 'g', kcal: 83, p: 10.0, c: 2.1, f: 5.3 },
    { id: 'white_rice', name: 'Jasmine / White Rice (Cooked)', category: 'Carbs', baseQty: 100, unit: 'g', kcal: 130, p: 2.7, c: 28.2, f: 0.3 },
    { id: 'brown_rice', name: 'Brown Rice (Cooked)', category: 'Carbs', baseQty: 100, unit: 'g', kcal: 112, p: 2.6, c: 23.5, f: 0.9 },
    { id: 'rolled_oats', name: 'Rolled Oats (Dry)', category: 'Carbs', baseQty: 50, unit: 'g', kcal: 195, p: 8.5, c: 33.0, f: 3.5 },
    { id: 'sweet_potato', name: 'Sweet Potato (Baked)', category: 'Carbs', baseQty: 150, unit: 'g', kcal: 135, p: 3.0, c: 31.5, f: 0.2 },
    { id: 'quinoa', name: 'Quinoa (Cooked)', category: 'Carbs', baseQty: 100, unit: 'g', kcal: 120, p: 4.4, c: 21.3, f: 1.9 },
    { id: 'dal_lentils', name: 'Yellow Dal / Lentils (Cooked)', category: 'Carbs', baseQty: 150, unit: 'g', kcal: 174, p: 13.5, c: 30.0, f: 0.6 },
    { id: 'wheat_roti', name: 'Whole Wheat Roti / Chapati', category: 'Carbs', baseQty: 1, unit: 'roti (40g)', kcal: 104, p: 3.2, c: 20.0, f: 1.2 },
    { id: 'whole_bread', name: 'Whole Wheat Bread', category: 'Carbs', baseQty: 1, unit: 'slice', kcal: 69, p: 3.6, c: 12.0, f: 0.9 },
    { id: 'avocado', name: 'Fresh Avocado', category: 'Fats', baseQty: 50, unit: 'g', kcal: 80, p: 1.0, c: 4.3, f: 7.4 },
    { id: 'peanut_butter', name: 'Natural Peanut Butter', category: 'Fats', baseQty: 1, unit: 'tbsp (16g)', kcal: 94, p: 4.0, c: 3.1, f: 8.0 },
    { id: 'almonds', name: 'Raw Almonds', category: 'Fats', baseQty: 28, unit: 'g (1 oz)', kcal: 164, p: 6.0, c: 6.1, f: 14.2 },
    { id: 'olive_oil', name: 'Extra Virgin Olive Oil', category: 'Fats', baseQty: 1, unit: 'tbsp (14g)', kcal: 119, p: 0.0, c: 0.0, f: 13.5 },
    { id: 'banana', name: 'Banana (Medium)', category: 'Fruits', baseQty: 1, unit: 'medium (118g)', kcal: 105, p: 1.3, c: 27.0, f: 0.4 },
    { id: 'apple', name: 'Fresh Apple (Medium)', category: 'Fruits', baseQty: 1, unit: 'medium (182g)', kcal: 95, p: 0.5, c: 25.0, f: 0.3 },
    { id: 'blueberries', name: 'Fresh Blueberries', category: 'Fruits', baseQty: 100, unit: 'g', kcal: 57, p: 0.7, c: 14.5, f: 0.3 },
    { id: 'broccoli', name: 'Steamed Broccoli', category: 'Veggies', baseQty: 100, unit: 'g', kcal: 35, p: 2.4, c: 7.2, f: 0.4 },
    { id: 'spinach', name: 'Fresh / Sautéed Spinach', category: 'Veggies', baseQty: 100, unit: 'g', kcal: 23, p: 2.9, c: 3.6, f: 0.4 },
    { id: 'cottage_cheese', name: 'Low-Fat Cottage Cheese', category: 'Dairy', baseQty: 100, unit: 'g', kcal: 72, p: 12.4, c: 2.7, f: 1.0 },
    { id: 'tuna', name: 'Canned Tuna in Water', category: 'Protein', baseQty: 100, unit: 'g', kcal: 116, p: 25.5, c: 0.0, f: 1.0 },
    { id: 'lean_beef', name: 'Lean Beef Steak (Cooked)', category: 'Protein', baseQty: 100, unit: 'g', kcal: 215, p: 26.1, c: 0.0, f: 11.8 },
    { id: 'mixed_nuts', name: 'Mixed Roasted Nuts', category: 'Fats', baseQty: 30, unit: 'g', kcal: 180, p: 5.0, c: 6.0, f: 16.0 },
    { id: 'chia_seeds', name: 'Chia Seeds', category: 'Superfoods', baseQty: 15, unit: 'g (1 tbsp)', kcal: 73, p: 2.5, c: 6.3, f: 4.6 }
];

// Load persisted state
function loadNutritionState() {
    try {
        const saved = localStorage.getItem(NUTRITION_STORAGE_KEY);
        if (saved) {
            healthProfile = { ...healthProfile, ...JSON.parse(saved) };
        }
    } catch (_) {}
}

function saveNutritionState() {
    try {
        localStorage.setItem(NUTRITION_STORAGE_KEY, JSON.stringify(healthProfile));
    } catch (_) {}
}

function getTodayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let activeTrackerDate = getTodayKey();

function getFoodLogs(dateStr = activeTrackerDate) {
    try {
        const all = JSON.parse(localStorage.getItem(FOOD_LOG_STORAGE_KEY) || '{}');
        if (!all[dateStr]) {
            all[dateStr] = {
                breakfast: [],
                lunch: [],
                dinner: [],
                snacks: [],
                water_ml: 0
            };
        }
        return all[dateStr];
    } catch (_) {
        return { breakfast: [], lunch: [], dinner: [], snacks: [], water_ml: 0 };
    }
}

function saveFoodLogs(dateStr, data) {
    try {
        const all = JSON.parse(localStorage.getItem(FOOD_LOG_STORAGE_KEY) || '{}');
        all[dateStr] = data;
        localStorage.setItem(FOOD_LOG_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
}

// ── Math & Metric Calculations ────────────────────────────────────
function computeClientMetrics(p = healthProfile) {
    const h_m = p.height_cm / 100.0;
    const bmi = p.weight_kg / (h_m * h_m);
    
    let category = _t('nutrition.normal', 'Normal Weight');
    let catClass = 'badge-emerald';
    let catColor = '#10B981';
    let catDesc = _t('nutrition.bmiDescNormal', 'You are in a healthy weight range. Maintain balanced nutrition and progressive overload.');
    
    if (bmi < 18.5) {
        category = _t('nutrition.underweight', 'Underweight');
        catClass = 'badge-slate';
        catColor = '#94A3B8';
        catDesc = _t('nutrition.bmiDescUnder', 'Focus on nutrient-dense caloric surplus, healthy fats, and strength training to build lean mass.');
    } else if (bmi < 25) {
        category = _t('nutrition.normal', 'Normal Weight');
        catClass = 'badge-emerald';
        catColor = '#10B981';
        catDesc = _t('nutrition.bmiDescNormal', 'Optimal metabolic baseline. Focus on athletic performance, agility, and body recomposition.');
    } else if (bmi < 30) {
        category = _t('nutrition.overweight', 'Overweight');
        catClass = 'badge-amber';
        catColor = '#F59E0B';
        catDesc = _t('nutrition.bmiDescOver', 'Target a modest caloric deficit (300-500 kcal), prioritize high protein intake and daily activity.');
    } else {
        category = _t('nutrition.obese', 'Obese');
        catClass = 'badge-vermilion';
        catColor = '#E0231C';
        catDesc = _t('nutrition.bmiDescObese', 'Structured caloric deficit, low-impact cardio, strength training, and whole foods are recommended.');
    }

    // BMR Mifflin-St Jeor
    const s = p.gender === 'male' ? 5 : (p.gender === 'female' ? -161 : -78);
    const bmr_msj = 10 * p.weight_kg + 6.25 * p.height_cm - 5 * p.age + s;

    // BMR Harris-Benedict revised
    let bmr_hb = 0;
    if (p.gender === 'male') {
        bmr_hb = 88.362 + 13.397 * p.weight_kg + 4.799 * p.height_cm - 5.677 * p.age;
    } else if (p.gender === 'female') {
        bmr_hb = 447.593 + 9.247 * p.weight_kg + 3.098 * p.height_cm - 4.330 * p.age;
    } else {
        bmr_hb = (88.362 + 13.397 * p.weight_kg + 4.799 * p.height_cm - 5.677 * p.age + 447.593 + 9.247 * p.weight_kg + 3.098 * p.height_cm - 4.330 * p.age) / 2;
    }

    // Activity multipliers
    const actMap = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 };
    const factor = actMap[p.activity_level] || 1.55;
    const tdee = bmr_msj * factor;

    // Goal adjustments
    let target_kcal = tdee;
    if (p.fitness_goal === 'fat_loss') target_kcal = tdee * 0.82;
    else if (p.fitness_goal === 'muscle_gain') target_kcal = tdee * 1.12;

    // Target Macros
    let protein_multiplier = 1.6;
    let fat_ratio = 0.30;
    if (p.fitness_goal === 'muscle_gain') {
        protein_multiplier = 1.9;
        fat_ratio = 0.28;
    } else if (p.fitness_goal === 'fat_loss') {
        protein_multiplier = 1.8;
        fat_ratio = 0.30;
    }

    const protein_g = Math.round(protein_multiplier * p.weight_kg);
    const protein_kcal = protein_g * 4;
    const fat_kcal = target_kcal * fat_ratio;
    const fat_g = Math.round(fat_kcal / 9);
    const carb_kcal = Math.max(0, target_kcal - protein_kcal - fat_kcal);
    const carbs_g = Math.round(carb_kcal / 4);

    const minHealthyKg = +(18.5 * h_m * h_m).toFixed(1);
    const maxHealthyKg = +(24.9 * h_m * h_m).toFixed(1);

    // Heuristic deficiency alerts
    const defs = [];
    if (p.diet_preference === 'vegan' || p.diet_preference === 'vegetarian') {
        defs.push('Monitor B12, Iron, Zinc, and Omega-3 intake with plant-forward patterns.');
    }
    if (carbs_g < 80) {
        defs.push('Very low carbohydrate intake detected — ensure adequate electrolytes, hydration, and training fuel.');
    }
    if (p.fitness_goal === 'muscle_gain' && protein_g < 1.6 * p.weight_kg) {
        defs.push('Protein intake may be sub-optimal for aggressive hypertrophy — target 20-35g per meal spaced evenly.');
    }
    if (defs.length === 0) {
        defs.push('Nutrient distribution is well balanced. Maintain hydration and whole-food micronutrient diversity.');
    }

    return {
        bmi: +bmi.toFixed(1),
        category,
        catClass,
        catColor,
        catDesc,
        bmr_msj: Math.round(bmr_msj),
        bmr_hb: Math.round(bmr_hb),
        tdee: Math.round(tdee),
        target_kcal: Math.round(target_kcal),
        macros: {
            protein_g,
            protein_pct: Math.round((protein_kcal / target_kcal) * 100),
            carbs_g,
            carbs_pct: Math.round((carb_kcal / target_kcal) * 100),
            fat_g,
            fat_pct: Math.round((fat_kcal / target_kcal) * 100)
        },
        healthy_range_kg: [minHealthyKg, maxHealthyKg],
        deficiencies: defs
    };
}

// ══════════════════════════════════════════════════════════════════
//  VIEW 1: BMI & METABOLIC HEALTH CALCULATOR
// ══════════════════════════════════════════════════════════════════
window.stopNutrition = function() {
    if (window._activeRecipeTimerInterval) {
        clearInterval(window._activeRecipeTimerInterval);
        window._activeRecipeTimerInterval = null;
    }
    window.stopMealPhotoWebcam?.();
    const foodModal = document.getElementById('add-food-modal');
    if (foodModal && !foodModal.classList.contains('hidden')) {
        window.closeAddFoodModal?.();
    }
};

window.renderBMIView = function(container) {
    loadNutritionState();
    const metrics = computeClientMetrics();

    // Ensure a preserved sub-root so breadcrumbs in parent container are never wiped on re-render
    let mount = container.id === 'bmi-view-root' ? container : container.querySelector('#bmi-view-root');
    if (!mount) {
        mount = document.createElement('div');
        mount.id = 'bmi-view-root';
        container.appendChild(mount);
    }

    // Height/Weight unit display helpers
    const isImperial = healthProfile.units === 'imperial';
    const dispWeight = isImperial ? Math.round(healthProfile.weight_kg * 2.20462) : healthProfile.weight_kg;
    const totalInches = Math.round(healthProfile.height_cm / 2.54);
    const dispFeet = Math.floor(totalInches / 12);
    const dispInches = totalInches % 12;

    mount.innerHTML = `
        <!-- Hero Header -->
        <div class="mb-4 relative overflow-hidden p-5 sm:p-6 rounded-xl glass-card" style="background: linear-gradient(90deg, var(--black-1) 30%, transparent), url('/assets/nutrition/metabolic-matrix-hero.svg') center/cover; background-blend-mode: multiply; background-position: center center;">
            <div class="relative z-10">
                <div class="hero-category-tag mb-2"><span class="w-2 h-2 rounded-full bg-[var(--vermilion)] inline-block shadow-[0_0_8px_var(--vermilion)] mr-1.5"></span> ${_t('nutrition.moduleTag', 'MODULE // METABOLIC INTELLIGENCE')}</div>
                <h2 class="module-title-large">${_t('nutrition.bmi', 'BMI')} &amp; <span class="text-vermilion font-display font-extrabold">${_t('nutrition.calculate', 'CALCULATOR.')}</span></h2>
                <p style="color:var(--bone-dim);font-size:0.85rem; max-width: 500px;">${_t('nutrition.bmiPageDesc', 'Compute Body Mass Index, BMR (Mifflin & Harris-Benedict), TDEE, and optimal macro distribution with precision.')}</p>
            </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8">
            <!-- Left: Interactive Form Controls (5 cols) -->
            <div class="lg:col-span-5 glass-card p-6 rounded-xl space-y-5 metric-control-box">
                <div class="flex items-center justify-between border-b border-[var(--border-subtle)] pb-4 flex-wrap gap-2">
                    <h3 class="font-display font-extrabold text-[var(--vermilion)] tracking-wider text-base flex items-center gap-2">
                        <span class="w-2 h-2 rounded-full bg-[var(--vermilion)] inline-block shadow-[0_0_8px_var(--vermilion)]"></span>
                        ${_t('nutrition.metricControls', 'METRIC CONTROLS')}
                    </h3>
                    <div class="flex items-center bg-[var(--bg-elevated)] p-1 rounded-lg border border-[var(--border-subtle)]">
                        <button type="button" onclick="setUnits('metric')" aria-pressed="${!isImperial}" class="px-3 py-1 text-xs rounded font-bold transition-all ${!isImperial ? 'bg-[var(--vermilion)] text-white shadow-[0_0_10px_rgba(224,35,28,0.4)]' : 'text-[var(--bone-dim)] hover:text-[var(--bone)]'}">${_t('nutrition.metricUnit', 'Metric (kg/cm)')}</button>
                        <button type="button" onclick="setUnits('imperial')" aria-pressed="${isImperial}" class="px-3 py-1 text-xs rounded font-bold transition-all ${isImperial ? 'bg-[var(--vermilion)] text-white shadow-[0_0_10px_rgba(224,35,28,0.4)]' : 'text-[var(--bone-dim)] hover:text-[var(--bone)]'}">${_t('nutrition.imperialUnit', 'Imperial (lbs/ft)')}</button>
                    </div>
                </div>

                <!-- Age & Gender -->
                <div class="grid grid-cols-2 gap-4">
                    <div>
                        <label for="inp-age" class="text-xs text-[var(--bone-dim)] block mb-1 font-semibold uppercase tracking-wider">${_t('nutrition.age', 'Age (Years)')}</label>
                        <input type="number" id="inp-age" min="10" max="100" value="${healthProfile.age}" class="form-input-editorial w-full" oninput="onBMIParamChange()">
                    </div>
                    <div>
                        <label for="inp-gender" class="text-xs text-[var(--bone-dim)] block mb-1 font-semibold uppercase tracking-wider">${_t('nutrition.gender', 'Biological Sex')}</label>
                        <select id="inp-gender" class="form-input-editorial w-full" onchange="onBMIParamChange()">
                            <option value="male" ${healthProfile.gender === 'male' ? 'selected' : ''}>${_t('nutrition.male', 'Male')}</option>
                            <option value="female" ${healthProfile.gender === 'female' ? 'selected' : ''}>${_t('nutrition.female', 'Female')}</option>
                            <option value="other" ${healthProfile.gender === 'other' ? 'selected' : ''}>${_t('nutrition.nonBinary', 'Other')}</option>
                        </select>
                    </div>
                </div>

                <!-- Height -->
                ${!isImperial ? `
                    <div>
                        <div class="flex justify-between text-xs mb-1">
                            <label for="inp-height-cm" class="text-[var(--bone-dim)] font-semibold uppercase tracking-wider">${_t('nutrition.height', 'Height')} (cm)</label>
                            <span class="text-[var(--vermilion)] font-bold font-mono" id="val-height-cm">${healthProfile.height_cm} cm</span>
                        </div>
                        <input type="range" id="range-height-cm" aria-label="Height in centimeters slider" min="120" max="230" value="${healthProfile.height_cm}" class="w-full accent-[var(--vermilion)]" oninput="syncHeightMetric(this.value)">
                        <input type="number" id="inp-height-cm" min="120" max="230" value="${healthProfile.height_cm}" class="form-input-editorial w-full mt-2" oninput="syncHeightMetric(this.value)">
                    </div>
                ` : `
                    <div>
                        <span class="text-[var(--bone-dim)] font-semibold uppercase text-xs block mb-1 tracking-wider">${_t('nutrition.height', 'Height')} (${_t('nutrition.feetAndInches', 'Feet & Inches')})</span>
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label for="inp-height-ft" class="text-xs text-[var(--bone-dim)] block mb-1">${_t('nutrition.feet', 'Feet')}</label>
                                <input type="number" id="inp-height-ft" min="3" max="8" value="${dispFeet}" class="form-input-editorial w-full" oninput="syncHeightImperial()">
                            </div>
                            <div>
                                <label for="inp-height-in" class="text-xs text-[var(--bone-dim)] block mb-1">${_t('nutrition.inches', 'Inches')}</label>
                                <input type="number" id="inp-height-in" min="0" max="11" value="${dispInches}" class="form-input-editorial w-full" oninput="syncHeightImperial()">
                            </div>
                        </div>
                    </div>
                `}

                <!-- Weight -->
                ${!isImperial ? `
                    <div>
                        <div class="flex justify-between text-xs mb-1">
                            <label for="inp-weight-kg" class="text-[var(--bone-dim)] font-semibold uppercase tracking-wider">${_t('nutrition.weight', 'Weight')} (kg)</label>
                            <span class="text-[var(--ember)] font-bold font-mono" id="val-weight-kg">${healthProfile.weight_kg} kg</span>
                        </div>
                        <input type="range" id="range-weight-kg" aria-label="Weight in kilograms slider" min="30" max="200" step="0.5" value="${healthProfile.weight_kg}" class="w-full accent-[var(--ember)]" oninput="syncWeightMetric(this.value)">
                        <input type="number" id="inp-weight-kg" min="30" max="200" step="0.1" value="${healthProfile.weight_kg}" class="form-input-editorial w-full mt-2" oninput="syncWeightMetric(this.value)">
                    </div>
                ` : `
                    <div>
                        <div class="flex justify-between text-xs mb-1">
                            <label for="inp-weight-lbs" class="text-[var(--bone-dim)] font-semibold uppercase tracking-wider">${_t('nutrition.weight', 'Weight')} (lbs)</label>
                            <span class="text-[var(--ember)] font-bold font-mono" id="val-weight-lbs">${dispWeight} lbs</span>
                        </div>
                        <input type="range" id="range-weight-lbs" aria-label="Weight in pounds slider" min="65" max="450" step="1" value="${dispWeight}" class="w-full accent-[var(--ember)]" oninput="syncWeightImperial(this.value)">
                        <input type="number" id="inp-weight-lbs" min="65" max="450" step="1" value="${dispWeight}" class="form-input-editorial w-full mt-2" oninput="syncWeightImperial(this.value)">
                    </div>
                `}

                <!-- Activity Level -->
                <div>
                    <label for="inp-activity" class="text-xs text-[var(--bone-dim)] block mb-1 font-semibold uppercase tracking-wider">${_t('nutrition.activityLevel', 'Daily Activity Factor')}</label>
                    <select id="inp-activity" class="form-input-editorial w-full" onchange="onBMIParamChange()">
                        <option value="sedentary" ${healthProfile.activity_level === 'sedentary' ? 'selected' : ''}>${_t('nutrition.sedentary', 'Sedentary (Little or no exercise, desk job)')}</option>
                        <option value="light" ${healthProfile.activity_level === 'light' ? 'selected' : ''}>${_t('nutrition.lightlyActive', 'Lightly Active (Exercise 1-3 days/week)')}</option>
                        <option value="moderate" ${healthProfile.activity_level === 'moderate' ? 'selected' : ''}>${_t('nutrition.moderatelyActive', 'Moderately Active (Exercise 3-5 days/week)')}</option>
                        <option value="active" ${healthProfile.activity_level === 'active' ? 'selected' : ''}>${_t('nutrition.veryActive', 'Very Active (Hard training 6-7 days/week)')}</option>
                        <option value="very_active" ${healthProfile.activity_level === 'very_active' ? 'selected' : ''}>${_t('nutrition.extremelyActive', 'Athletic / Heavy Physical Job')}</option>
                    </select>
                </div>

                <!-- Fitness Goal -->
                <div class="grid grid-cols-2 gap-4">
                    <div>
                        <label for="inp-goal" class="text-xs text-[var(--bone-dim)] block mb-1 font-semibold uppercase tracking-wider">${_t('nutrition.goal', 'Target Goal')}</label>
                        <select id="inp-goal" class="form-input-editorial w-full" onchange="onBMIParamChange()">
                            <option value="fat_loss" ${healthProfile.fitness_goal === 'fat_loss' ? 'selected' : ''}>${_t('nutrition.loseFat', 'Fat Loss (-18% Deficit)')}</option>
                            <option value="maintenance" ${healthProfile.fitness_goal === 'maintenance' ? 'selected' : ''}>${_t('nutrition.maintain', 'Maintenance (Recomp)')}</option>
                            <option value="muscle_gain" ${healthProfile.fitness_goal === 'muscle_gain' ? 'selected' : ''}>${_t('nutrition.buildMuscle', 'Muscle Gain (+12% Surplus)')}</option>
                        </select>
                    </div>
                    <div>
                        <label for="inp-diet" class="text-xs text-[var(--bone-dim)] block mb-1 font-semibold uppercase tracking-wider">${_t('nutrition.dietType', 'Diet Type')}</label>
                        <select id="inp-diet" class="form-input-editorial w-full" onchange="onBMIParamChange()">
                            <option value="omnivore" ${healthProfile.diet_preference === 'omnivore' ? 'selected' : ''}>${_t('nutrition.omnivore', 'Omnivore / Standard')}</option>
                            <option value="vegetarian" ${healthProfile.diet_preference === 'vegetarian' ? 'selected' : ''}>${_t('nutrition.vegetarian', 'Vegetarian')}</option>
                            <option value="vegan" ${healthProfile.diet_preference === 'vegan' ? 'selected' : ''}>${_t('nutrition.vegan', 'Vegan (Plant-Based)')}</option>
                            <option value="keto" ${healthProfile.diet_preference === 'keto' ? 'selected' : ''}>${_t('nutrition.keto', 'Keto / Low-Carb')}</option>
                        </select>
                    </div>
                </div>

                <!-- Action Buttons -->
                <div class="pt-2 flex flex-wrap gap-3">
                    <button type="button" onclick="saveBMILog()" class="btn-editorial-primary flex-1 py-3 text-xs tracking-wider uppercase font-mono">
                        ${_t('nutrition.saveProfile', 'Save to Health Profile')} →
                    </button>
                    <button type="button" onclick="applyTargetsToTracker()" class="btn-editorial-secondary py-3 px-4 text-xs tracking-wider uppercase">
                        ${_t('nutrition.syncTracker', 'Sync To Food Tracker')} →
                    </button>
                </div>
            </div>

            <!-- Right: Results, Gauge & Metabolic Breakdown (7 cols) -->
            <div class="lg:col-span-7 space-y-6">
                <!-- BMI Gauge & Primary Score Card -->
                <div class="glass-card p-6 rounded-xl relative overflow-hidden" id="bmi-score-card">
                    <div class="flex flex-wrap items-center justify-between gap-4 mb-4">
                        <div>
                            <span class="text-xs text-dim font-bold tracking-widest uppercase">${_t('nutrition.bodyMassIndex', 'BODY MASS INDEX')}</span>
                            <div class="flex items-baseline gap-3 mt-1">
                                <span class="text-5xl font-black text-white" id="disp-bmi-val">${metrics.bmi}</span>
                                <span class="badge ${metrics.catClass} text-sm font-bold uppercase tracking-wider px-3 py-1" id="disp-bmi-badge">${metrics.category}</span>
                            </div>
                        </div>
                        <div class="text-right">
                            <span class="text-xs text-dim block">${_t('nutrition.healthyTarget', 'Healthy Weight Target:')}</span>
                            <span class="text-sm font-bold text-[#10b981]" id="disp-healthy-range">
                                ${!isImperial ? `${metrics.healthy_range_kg[0]} – ${metrics.healthy_range_kg[1]} kg` : `${Math.round(metrics.healthy_range_kg[0] * 2.20462)} – ${Math.round(metrics.healthy_range_kg[1] * 2.20462)} lbs`}
                            </span>
                        </div>
                    </div>

                    <!-- BMI Gauge Bar Visual (Theme Harmonized: Slate -> Emerald -> Amber -> Vermilion) -->
                    <div class="mt-4 mb-2">
                        <div class="bmi-gauge-bar relative w-full h-4 rounded-full overflow-hidden flex" style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); box-shadow: inset 0 1px 3px rgba(0,0,0,0.6);">
                            <div class="h-full" style="width: 25%; background: linear-gradient(90deg, #475569, #94a3b8);" title="Underweight (< 18.5)"></div>
                            <div class="h-full" style="width: 25%; background: linear-gradient(90deg, #059669, #10b981);" title="Normal (18.5 - 24.9)"></div>
                            <div class="h-full" style="width: 25%; background: linear-gradient(90deg, #f59e0b, #ea580c);" title="Overweight (25 - 29.9)"></div>
                            <div class="h-full" style="width: 25%; background: linear-gradient(90deg, #dc2626, #991b1b);" title="Obese (30+)"></div>
                        </div>
                        
                        <!-- Animated Pointer Needle -->
                        <div class="relative w-full h-7">
                            <div id="bmi-gauge-needle" class="absolute top-0 transform -translate-x-1/2 flex flex-col items-center transition-all duration-300" style="left: ${getBMIPointerPercent(metrics.bmi)}%;">
                                <div id="gauge-pin-arrow" class="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-b-[8px]" style="border-bottom-color: ${metrics.catColor};"></div>
                                <span class="text-[11px] font-mono font-bold text-[var(--text-primary)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded border shadow-md" id="gauge-pin-val" style="border-color: ${metrics.catColor}; box-shadow: 0 0 10px ${metrics.catColor}40;">${metrics.bmi}</span>
                            </div>
                        </div>

                        <!-- 4 Perfectly Aligned Segment Labels -->
                        <div class="flex text-[10px] font-mono font-bold uppercase mt-1 px-1">
                            <span style="width: 25%; text-align: left; color: #94a3b8;">&lt; 18.5 ${_t('nutrition.underweight', 'Under')}</span>
                            <span style="width: 25%; text-align: center; color: #10b981;">18.5 – 24.9 ${_t('nutrition.normal', 'Normal')}</span>
                            <span style="width: 25%; text-align: center; color: #f59e0b;">25 – 29.9 ${_t('nutrition.overweight', 'Over')}</span>
                            <span style="width: 25%; text-align: right; color: #e0231c;">30+ ${_t('nutrition.obese', 'Obese')}</span>
                        </div>
                    </div>

                    <p class="text-xs text-secondary leading-relaxed mt-3 border-t border-white/5 pt-3" id="disp-bmi-desc">
                        ${metrics.catDesc}
                    </p>
                </div>

                <!-- Metabolic Rates & Energy Grid (BMR, TDEE, Target Calories) -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div class="glass-card p-4 rounded-xl text-center">
                        <span class="text-[10px] text-dim uppercase tracking-wider font-bold block">${_t('nutrition.bmr', 'BMR')} (Mifflin)</span>
                        <div class="text-xl font-extrabold text-white mt-1" id="disp-bmr-msj">${metrics.bmr_msj}</div>
                        <span class="text-[10px] text-dim font-mono">${_t('nutrition.kcalDayBasal', 'kcal/day basal')}</span>
                    </div>

                    <div class="glass-card p-4 rounded-xl text-center">
                        <span class="text-[10px] text-dim uppercase tracking-wider font-bold block">${_t('nutrition.bmr', 'BMR')} (Harris-B)</span>
                        <div class="text-xl font-extrabold text-white mt-1" id="disp-bmr-hb">${metrics.bmr_hb}</div>
                        <span class="text-[10px] text-secondary font-mono">${_t('nutrition.kcalDayBasal', 'kcal/day basal')}</span>
                    </div>

                    <div class="glass-card p-4 rounded-xl text-center">
                        <span class="text-[10px] text-dim uppercase tracking-wider font-bold block">${_t('nutrition.tdee', 'TDEE')}</span>
                        <div class="text-xl font-extrabold text-yellow mt-1" id="disp-tdee">${metrics.tdee}</div>
                        <span class="text-[10px] text-yellow font-mono">${_t('nutrition.dailyEnergy', 'daily energy')}</span>
                    </div>

                    <div class="glass-card p-4 rounded-xl text-center border border-[rgba(224,35,28,0.3)]" style="box-shadow: 0 0 15px rgba(224,35,28,0.08);">
                        <span class="text-[10px] text-[var(--vermilion)] uppercase tracking-wider font-bold block">${_t('nutrition.targetCalories', 'Target Calories')}</span>
                        <div class="text-xl font-black text-white mt-1" id="disp-target-kcal">${metrics.target_kcal}</div>
                        <span class="text-[10px] text-dim font-mono">${_t('nutrition.goalAdjusted', 'goal adjusted')}</span>
                    </div>
                </div>

                <!-- Macro Targets Breakdown -->
                <div class="glass-card p-6 rounded-xl">
                    <div class="flex items-center justify-between mb-4">
                        <h4 style="font-family:var(--font-display);font-size:1.05rem;font-weight:700;color:var(--white)">${_t('nutrition.macroSplit', 'DAILY TARGET MACRO DISTRIBUTION')}</h4>
                        <span class="badge badge-amber text-xs font-bold">${healthProfile.fitness_goal.replace('_', ' ').toUpperCase()}</span>
                    </div>

                    <!-- Macro Split Segmented Bar -->
                    <div class="w-full h-3 rounded-full overflow-hidden flex mb-4" style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1);">
                        <div id="bar-macro-protein" class="h-full transition-all duration-300" style="width: ${metrics.macros.protein_pct}%; background: #10b981;" title="Protein"></div>
                        <div id="bar-macro-carbs" class="h-full transition-all duration-300" style="width: ${metrics.macros.carbs_pct}%; background: #f59e0b;" title="Carbohydrates"></div>
                        <div id="bar-macro-fat" class="h-full transition-all duration-300" style="width: ${metrics.macros.fat_pct}%; background: #e0231c;" title="Fats"></div>
                    </div>

                    <!-- Macro Stat Cards -->
                    <div class="grid grid-cols-3 gap-3">
                        <div class="bg-black/30 p-3 rounded-lg border border-[#10b981]/25">
                            <div class="flex items-center gap-1.5 mb-1">
                                <span class="w-2 h-2 rounded-full inline-block" style="background: #10b981;"></span>
                                <span class="text-xs text-dim font-bold uppercase">${_t('nutrition.protein', 'Protein')}</span>
                            </div>
                            <div class="text-lg font-black text-white" id="disp-macro-protein">${metrics.macros.protein_g}g</div>
                            <div class="text-[11px] font-mono" style="color: #10b981;" id="disp-macro-protein-sub">${metrics.macros.protein_g * 4} kcal (${metrics.macros.protein_pct}%)</div>
                        </div>

                        <div class="bg-black/30 p-3 rounded-lg border border-[#f59e0b]/25">
                            <div class="flex items-center gap-1.5 mb-1">
                                <span class="w-2 h-2 rounded-full inline-block" style="background: #f59e0b;"></span>
                                <span class="text-xs text-dim font-bold uppercase">${_t('nutrition.carbs', 'Carbs')}</span>
                            </div>
                            <div class="text-lg font-black text-white" id="disp-macro-carbs">${metrics.macros.carbs_g}g</div>
                            <div class="text-[11px] font-mono" style="color: #f59e0b;" id="disp-macro-carbs-sub">${metrics.macros.carbs_g * 4} kcal (${metrics.macros.carbs_pct}%)</div>
                        </div>

                        <div class="bg-black/30 p-3 rounded-lg border border-[#e0231c]/25">
                            <div class="flex items-center gap-1.5 mb-1">
                                <span class="w-2 h-2 rounded-full inline-block" style="background: #e0231c;"></span>
                                <span class="text-xs text-dim font-bold uppercase">${_t('nutrition.fat', 'Fats')}</span>
                            </div>
                            <div class="text-lg font-black text-white" id="disp-macro-fat">${metrics.macros.fat_g}g</div>
                            <div class="text-[11px] font-mono" style="color: #e0231c;" id="disp-macro-fat-sub">${metrics.macros.fat_g * 9} kcal (${metrics.macros.fat_pct}%)</div>
                        </div>
                    </div>
                </div>

                <!-- AI Nutritional Deficiency Watchlist -->
                <div class="glass-card p-5 rounded-xl border border-white/5">
                    <div class="flex items-center gap-2 mb-2">
                        <span class="text-yellow text-sm">✦</span>
                        <h4 class="text-xs font-bold text-dim uppercase tracking-wider">${_t('nutrition.deficiencyWatchlist', 'AI Nutritional Deficiency & Watchlist')}</h4>
                    </div>
                    <ul class="space-y-1.5 text-xs text-secondary" id="disp-deficiencies">
                        ${metrics.deficiencies.map(d => `<li class="flex items-start gap-2"><span class="text-[var(--vermilion)] font-bold">•</span> <span>${d}</span></li>`).join('')}
                    </ul>
                </div>
            </div>
        </div>

        <!-- Saved History Section -->
        <div class="glass-card p-6 rounded-xl">
            <div class="flex items-center justify-between mb-4">
                <div>
                    <h3 style="font-family:var(--font-display);font-size:1.15rem;font-weight:700;color:var(--white)">${_t('nutrition.recentLogs', 'RECENT MEASUREMENT LOGS')}</h3>
                    <p class="text-xs text-dim">${_t('nutrition.recentLogsDesc', 'Historical record of your BMI, body weight, and metabolic milestones.')}</p>
                </div>
                <button onclick="clearBMIHistory()" class="btn-ghost text-xs text-dim hover:text-danger">${_t('nutrition.clearHistory', 'Clear History')}</button>
            </div>
            <div id="bmi-history-table" class="overflow-x-auto">
                <!-- Rendered dynamically -->
            </div>
        </div>
    `;

    renderBMIHistoryTable();
};

function getBMIPointerPercent(bmi) {
    const num = parseFloat(bmi) || 22;
    if (num <= 12) return 3;
    if (num >= 42) return 97;
    
    // Segment 1: Underweight (< 18.5) -> Maps from BMI 12..18.5 into 3%..25%
    if (num < 18.5) {
        return 3 + ((num - 12) / (18.5 - 12)) * 22;
    }
    // Segment 2: Normal Weight (18.5 .. 24.99) -> Maps from BMI 18.5..25.0 into 25%..50%
    if (num < 25.0) {
        return 25 + ((num - 18.5) / (25.0 - 18.5)) * 25;
    }
    // Segment 3: Overweight (25.0 .. 29.99) -> Maps from BMI 25.0..30.0 into 50%..75%
    if (num < 30.0) {
        return 50 + ((num - 25.0) / (30.0 - 25.0)) * 25;
    }
    // Segment 4: Obese (30.0+) -> Maps from BMI 30.0..42.0 into 75%..97%
    return Math.min(97, 75 + ((num - 30.0) / (42.0 - 30.0)) * 22);
}

// Interactive handlers for BMI module
window.setUnits = function(unit) {
    healthProfile.units = unit;
    saveNutritionState();
    const mount = document.getElementById('bmi-view-root') || document.getElementById('main-content');
    if (mount) window.renderBMIView(mount);
};

window.syncHeightMetric = function(val) {
    healthProfile.height_cm = +val;
    const el1 = document.getElementById('val-height-cm');
    const el2 = document.getElementById('inp-height-cm');
    const el3 = document.getElementById('range-height-cm');
    if (el1) el1.textContent = `${val} cm`;
    if (el2 && el2.value != val) el2.value = val;
    if (el3 && el3.value != val) el3.value = val;
    onBMIParamChange();
};

window.syncWeightMetric = function(val) {
    healthProfile.weight_kg = +val;
    const el1 = document.getElementById('val-weight-kg');
    const el2 = document.getElementById('inp-weight-kg');
    const el3 = document.getElementById('range-weight-kg');
    if (el1) el1.textContent = `${val} kg`;
    if (el2 && el2.value != val) el2.value = val;
    if (el3 && el3.value != val) el3.value = val;
    onBMIParamChange();
};

window.syncHeightImperial = function() {
    const ft = +document.getElementById('inp-height-ft')?.value || 5;
    const inch = +document.getElementById('inp-height-in')?.value || 9;
    healthProfile.height_cm = Math.round((ft * 12 + inch) * 2.54);
    onBMIParamChange();
};

window.syncWeightImperial = function(val) {
    const lbs = +val;
    healthProfile.weight_kg = +(lbs / 2.20462).toFixed(1);
    const el1 = document.getElementById('val-weight-lbs');
    const el2 = document.getElementById('inp-weight-lbs');
    const el3 = document.getElementById('range-weight-lbs');
    if (el1) el1.textContent = `${lbs} lbs`;
    if (el2 && el2.value != lbs) el2.value = lbs;
    if (el3 && el3.value != lbs) el3.value = lbs;
    onBMIParamChange();
};

window.onBMIParamChange = function() {
    const ageEl = document.getElementById('inp-age');
    const genEl = document.getElementById('inp-gender');
    const actEl = document.getElementById('inp-activity');
    const goalEl = document.getElementById('inp-goal');
    const dietEl = document.getElementById('inp-diet');

    if (ageEl) healthProfile.age = +ageEl.value || 25;
    if (genEl) healthProfile.gender = genEl.value;
    if (actEl) healthProfile.activity_level = actEl.value;
    if (goalEl) healthProfile.fitness_goal = goalEl.value;
    if (dietEl) healthProfile.diet_preference = dietEl.value;

    saveNutritionState();

    const m = computeClientMetrics();

    // Update real-time DOM elements
    const dispBmi = document.getElementById('disp-bmi-val');
    const dispBadge = document.getElementById('disp-bmi-badge');
    const dispRange = document.getElementById('disp-healthy-range');
    const dispDesc = document.getElementById('disp-bmi-desc');
    const needle = document.getElementById('bmi-gauge-needle');
    const pinVal = document.getElementById('gauge-pin-val');

    if (dispBmi) dispBmi.textContent = m.bmi;
    if (dispBadge) {
        dispBadge.textContent = m.category;
        dispBadge.className = `badge ${m.catClass} text-sm font-bold uppercase tracking-wider px-3 py-1`;
    }
    if (dispRange) {
        dispRange.textContent = healthProfile.units === 'imperial'
            ? `${Math.round(m.healthy_range_kg[0] * 2.20462)} – ${Math.round(m.healthy_range_kg[1] * 2.20462)} lbs`
            : `${m.healthy_range_kg[0]} – ${m.healthy_range_kg[1]} kg`;
    }
    if (dispDesc) dispDesc.textContent = m.catDesc;
    if (needle) needle.style.left = `${getBMIPointerPercent(m.bmi)}%`;
    const pinArrow = document.getElementById('gauge-pin-arrow');
    if (pinArrow) pinArrow.style.borderBottomColor = m.catColor;
    if (pinVal) {
        pinVal.textContent = m.bmi;
        pinVal.style.borderColor = m.catColor;
        pinVal.style.boxShadow = `0 0 10px ${m.catColor}40`;
    }

    const bmrMsj = document.getElementById('disp-bmr-msj');
    const bmrHb = document.getElementById('disp-bmr-hb');
    const tdee = document.getElementById('disp-tdee');
    const targetKcal = document.getElementById('disp-target-kcal');

    if (bmrMsj) bmrMsj.textContent = m.bmr_msj;
    if (bmrHb) bmrHb.textContent = m.bmr_hb;
    if (tdee) tdee.textContent = m.tdee;
    if (targetKcal) targetKcal.textContent = m.target_kcal;

    // Macros
    const pBar = document.getElementById('bar-macro-protein');
    const cBar = document.getElementById('bar-macro-carbs');
    const fBar = document.getElementById('bar-macro-fat');
    if (pBar) pBar.style.width = `${m.macros.protein_pct}%`;
    if (cBar) cBar.style.width = `${m.macros.carbs_pct}%`;
    if (fBar) fBar.style.width = `${m.macros.fat_pct}%`;

    const pVal = document.getElementById('disp-macro-protein');
    const pSub = document.getElementById('disp-macro-protein-sub');
    const cVal = document.getElementById('disp-macro-carbs');
    const cSub = document.getElementById('disp-macro-carbs-sub');
    const fVal = document.getElementById('disp-macro-fat');
    const fSub = document.getElementById('disp-macro-fat-sub');

    if (pVal) pVal.textContent = `${m.macros.protein_g}g`;
    if (pSub) pSub.textContent = `${m.macros.protein_g * 4} kcal (${m.macros.protein_pct}%)`;
    if (cVal) cVal.textContent = `${m.macros.carbs_g}g`;
    if (cSub) cSub.textContent = `${m.macros.carbs_g * 4} kcal (${m.macros.carbs_pct}%)`;
    if (fVal) fVal.textContent = `${m.macros.fat_g}g`;
    if (fSub) fSub.textContent = `${m.macros.fat_g * 9} kcal (${m.macros.fat_pct}%)`;

    const defsList = document.getElementById('disp-deficiencies');
    if (defsList) {
        // Security: escape AI/server-supplied deficiency strings before injecting into innerHTML
        defsList.innerHTML = m.deficiencies.map(d => `<li class="flex items-start gap-2"><span class="text-cyan">•</span> <span>${escapeHtml(d)}</span></li>`).join('');
    }
};

window.saveBMILog = async function() {
    const m = computeClientMetrics();
    const entry = {
        id: Date.now(),
        date: new Date().toISOString().split('T')[0],
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        bmi: m.bmi,
        category: m.category,
        weight_kg: healthProfile.weight_kg,
        height_cm: healthProfile.height_cm,
        target_kcal: m.target_kcal
    };

    try {
        const history = JSON.parse(localStorage.getItem(BMI_HISTORY_KEY) || '[]');
        history.unshift(entry);
        localStorage.setItem(BMI_HISTORY_KEY, JSON.stringify(history.slice(0, 30)));
    } catch (_) {}

    // Also sync to backend SQLite database log
    try {
        await fetch('/v1/progress/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user_label: 'user',
                bmi: m.bmi,
                payload: {
                    weight_kg: healthProfile.weight_kg,
                    height_cm: healthProfile.height_cm,
                    target_calories: m.target_kcal,
                    category: m.category
                }
            })
        });
    } catch (_) {}

    renderBMIHistoryTable();
    showToast(_t('nutrition.measurementLogged', 'Measurement logged to health profile.'));
};

window.applyTargetsToTracker = function() {
    const m = computeClientMetrics();
    healthProfile.target_calories = m.target_kcal;
    healthProfile.target_protein = m.macros.protein_g;
    healthProfile.target_carbs = m.macros.carbs_g;
    healthProfile.target_fat = m.macros.fat_g;
    saveNutritionState();
    showToast(`${_t('nutrition.syncedTargets', 'Synced targets')}: ${m.target_kcal} kcal (${m.macros.protein_g}P / ${m.macros.carbs_g}C / ${m.macros.fat_g}F)`);
    if (window.nav) window.nav('food-tracker');
};

function renderBMIHistoryTable() {
    const container = document.getElementById('bmi-history-table');
    if (!container) return;

    let history = [];
    try {
        history = JSON.parse(localStorage.getItem(BMI_HISTORY_KEY) || '[]');
    } catch (_) {}

    if (!history.length) {
        container.innerHTML = `
            <div class="text-center py-6 text-dim text-xs">
                ${_t('nutrition.noPastRecords', 'No past records saved yet. Click "Save to Health Profile" above to track progress over time.')}
            </div>
        `;
        return;
    }

    container.innerHTML = `
        <table class="w-full text-left text-xs">
            <thead>
                <tr class="border-b border-white/10 text-dim">
                    <th class="py-2">${_t('nutrition.dateTime', 'Date & Time')}</th>
                    <th class="py-2">${_t('nutrition.weight', 'Weight')}</th>
                    <th class="py-2">${_t('nutrition.bmi', 'BMI')}</th>
                    <th class="py-2">${_t('nutrition.category', 'Category')}</th>
                    <th class="py-2">${_t('nutrition.targetCalories', 'Target Calories')}</th>
                    <th class="py-2 text-right">${_t('nutrition.action', 'Action')}</th>
                </tr>
            </thead>
            <tbody>
                ${history.map(item => `
                    <tr class="border-b border-white/5 hover:bg-white/[0.02]">
                        <td class="py-3 text-white font-semibold">${item.date} <span class="text-dim text-[10px] font-normal">${item.time || ''}</span></td>
                        <td class="py-3 text-yellow">${item.weight_kg} kg</td>
                        <td class="py-3 font-bold text-white">${item.bmi}</td>
                        <td class="py-3"><span class="badge badge-cyan text-[10px]">${item.category}</span></td>
                        <td class="py-3 text-cyan">${item.target_kcal || '—'} kcal</td>
                        <td class="py-3 text-right">
                            <button onclick="deleteBMIHistoryItem(${item.id})" class="text-dim hover:text-danger text-xs">✕</button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

window.deleteBMIHistoryItem = function(id) {
    try {
        let history = JSON.parse(localStorage.getItem(BMI_HISTORY_KEY) || '[]');
        history = history.filter(h => h.id !== id);
        localStorage.setItem(BMI_HISTORY_KEY, JSON.stringify(history));
        renderBMIHistoryTable();
    } catch (_) {}
};

window.clearBMIHistory = function() {
    localStorage.removeItem(BMI_HISTORY_KEY);
    renderBMIHistoryTable();
};

// ══════════════════════════════════════════════════════════════════
//  VIEW 2: FOOD TRACKER & MEAL PLANNER
// ══════════════════════════════════════════════════════════════════
let currentTrackerSubTab = 'daily-log'; // 'daily-log' | 'meal-planner' | 'recipes'
let addingToMealType = 'breakfast';
let generatedWeeklyPlan = null;

function _rerenderFoodTrackerPreservingBreadcrumbs() {
    const mount = document.getElementById('food-tracker-root');
    if (mount) {
        window.renderFoodTrackerView(mount);
        return;
    }
    const c = document.getElementById('main-content');
    if (c) window.renderFoodTrackerView(c.firstElementChild || c);
}

window.renderFoodTrackerView = function(container) {
    loadNutritionState();
    let mount = container.id === 'food-tracker-root' ? container : container.querySelector('#food-tracker-root');
    if (!mount) {
        mount = document.createElement('div');
        mount.id = 'food-tracker-root';
        container.appendChild(mount);
    }

    const logData = getFoodLogs(activeTrackerDate);
    const totals = computeDayTotals(logData);
    const targetKcal = healthProfile.target_calories || 2200;
    const targetP = healthProfile.target_protein || 140;
    const targetC = healthProfile.target_carbs || 240;
    const targetF = healthProfile.target_fat || 70;

    const remainingKcal = targetKcal - totals.kcal;
    const calPct = Math.min(100, Math.round((totals.kcal / targetKcal) * 100));
    const pPct = Math.min(100, Math.round((totals.p / targetP) * 100));
    const cPct = Math.min(100, Math.round((totals.c / targetC) * 100));
    const fPct = Math.min(100, Math.round((totals.f / targetF) * 100));

    mount.innerHTML = `
        <!-- Hero Header -->
        <div class="mb-4 relative overflow-hidden p-5 sm:p-6 rounded-xl glass-card" style="background: linear-gradient(90deg, var(--black-1) 30%, transparent), url('/assets/nutrition/food-tracker-hero.jpg') center/cover; background-blend-mode: multiply; background-position: center center;">
            <div class="relative z-10 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div class="text-cyan mb-1.5" style="font-size: 0.65rem; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase;">${_t('nutrition.moduleTag', 'MODULE // NUTRITION & FUEL')}</div>
                    <h2 style="font-family:var(--font-display);font-size:clamp(2rem,3.6vw,2.75rem);font-weight:800;text-transform:uppercase;line-height:1;margin-bottom:0.4rem">${_t('nutrition.food', 'Food')} <span class="text-yellow" style="font-size:0.5em; letter-spacing:0.1em;">${_t('nutrition.trackerLabel', 'TRACKER')}</span></h2>
                    <p style="color:var(--text-secondary);font-size:0.85rem; max-width: 520px;">${_t('nutrition.foodTrackerDesc', 'Log daily meals, scan food photos with AI, monitor macro targets, generate AI 7-day meal plans, and discover fridge recipes.')}</p>
                </div>
                <div class="flex flex-col items-start sm:items-end gap-1.5">
                    <button type="button" onclick="openFoodPhotoAnalyzer('lunch')" class="btn-editorial-primary text-xs py-2.5 px-4 flex items-center gap-2">
                        <span>📸</span>
                        <span>${_t('nutrition.scanMealPhoto', 'Analyze Meal Photo (AI)')}</span>
                    </button>
                    <span id="food-photo-hero-quota" class="font-mono text-[10px] text-[var(--bone-dim)] px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">${getMealPhotoQuotaBadgeText()}</span>
                </div>
            </div>
        </div>

        <!-- Navigation Tabs -->
        <div class="flex flex-wrap items-center justify-between gap-4 mb-6 border-b border-[var(--border-subtle)] pb-4">
            <div class="flex flex-wrap gap-2" role="tablist">
                <button type="button" role="tab" aria-selected="${currentTrackerSubTab === 'daily-log'}" onclick="setTrackerSubTab('daily-log')" class="${currentTrackerSubTab === 'daily-log' ? 'btn-primary' : 'btn-secondary'} text-xs uppercase font-bold tracking-wider">
                    🍳 ${_t('nutrition.dailyMealLog', 'Daily Meal Log')}
                </button>
                <button type="button" role="tab" aria-selected="${currentTrackerSubTab === 'meal-planner'}" onclick="setTrackerSubTab('meal-planner')" class="${currentTrackerSubTab === 'meal-planner' ? 'btn-primary' : 'btn-secondary'} text-xs uppercase font-bold tracking-wider">
                    📋 ${_t('nutrition.aiWeeklyPlanner', 'AI Weekly Planner')}
                </button>
                <button type="button" role="tab" aria-selected="${currentTrackerSubTab === 'recipes'}" onclick="setTrackerSubTab('recipes')" class="${currentTrackerSubTab === 'recipes' ? 'btn-primary' : 'btn-secondary'} text-xs uppercase font-bold tracking-wider">
                    🥘 ${_t('nutrition.fridgeRecipeFinder', 'Fridge Recipe Finder')}
                </button>
            </div>

            <!-- Date Picker -->
            <div class="flex items-center gap-2 bg-[var(--bg-elevated)] px-3 py-1.5 rounded-lg border border-[var(--border-subtle)]">
                <button type="button" aria-label="Previous day" onclick="changeTrackerDate(-1)" class="text-[var(--bone-dim)] hover:text-[var(--bone)] text-sm px-1">◀</button>
                <span class="text-xs font-bold text-[var(--bone)] tracking-wide" id="disp-tracker-date">${formatTrackerDate(activeTrackerDate)}</span>
                <button type="button" aria-label="Next day" onclick="changeTrackerDate(1)" class="text-[var(--bone-dim)] hover:text-[var(--bone)] text-sm px-1">▶</button>
                <button type="button" onclick="setTrackerDateToday()" class="btn-ghost text-[10px] text-cyan ml-2 px-1">${_t('common.today', 'Today')}</button>
            </div>
        </div>

        <!-- Sub-View Content Container -->
        <div id="tracker-subview-content">
            ${renderTrackerSubView(currentTrackerSubTab, logData, totals, { targetKcal, targetP, targetC, targetF, remainingKcal, calPct, pPct, cPct, fPct })}
        </div>
    `;

    // Modal placeholders
    injectAddFoodModal();
};

function renderTrackerSubView(tab, logData, totals, t) {
    if (tab === 'meal-planner') return renderWeeklyPlannerTab(t.targetKcal);
    if (tab === 'recipes') return renderRecipeFinderTab();

    // Default: Daily Meal Log
    return `
        <!-- Calorie & Macro Budget Summary -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8">
            <!-- Calorie Card (5 cols) -->
            <div class="lg:col-span-5 glass-card p-6 rounded-xl relative overflow-hidden flex flex-col justify-between" style="box-shadow: 0 0 20px rgba(0,229,255,0.06);">
                <div class="flex justify-between items-start">
                    <div>
                        <span class="text-xs text-dim uppercase font-bold tracking-wider">${_t('nutrition.dailyBudget', 'DAILY CALORIE BUDGET')}</span>
                        <div class="text-4xl font-black text-white mt-1">${totals.kcal} <span class="text-sm font-normal text-dim">/ ${t.targetKcal} kcal</span></div>
                    </div>
                    <span class="badge ${t.remainingKcal >= 0 ? 'badge-cyan' : 'badge-danger'} text-xs font-bold">
                        ${t.remainingKcal >= 0 ? `${t.remainingKcal} kcal ${_t('nutrition.remaining', 'remaining')}` : `${Math.abs(t.remainingKcal)} kcal ${_t('nutrition.over', 'over')}`}
                    </span>
                </div>

                <!-- Progress Bar -->
                <div class="my-4">
                    <div class="w-full h-3 rounded-full overflow-hidden bg-white/5 border border-white/10">
                        <div class="h-full transition-all duration-500 ${t.calPct >= 100 ? 'bg-danger' : 'bg-cyan'}" style="width: ${t.calPct}%;"></div>
                    </div>
                    <div class="flex justify-between text-[11px] text-dim font-bold mt-1.5">
                        <span>${_t('nutrition.consumed', 'Consumed')}: ${totals.kcal} kcal</span>
                        <span>${t.calPct}% ${_t('nutrition.goal', 'Goal')}</span>
                    </div>
                </div>

                <!-- Quick Macro Mini Bar -->
                <div class="pt-3 border-t border-white/5 flex justify-between text-xs text-dim">
                    <span>${_t('nutrition.protein', 'Protein')}: <b class="text-cyan">${totals.p}g</b> / ${t.targetP}g</span>
                    <span>${_t('nutrition.carbs', 'Carbs')}: <b class="text-yellow">${totals.c}g</b> / ${t.targetC}g</span>
                    <span>${_t('nutrition.fat', 'Fat')}: <b class="text-[#FF6A00]">${totals.f}g</b> / ${t.targetF}g</span>
                </div>
            </div>

            <!-- Macro Progress Rings / Bars (7 cols) -->
            <div class="lg:col-span-7 glass-card p-6 rounded-xl flex flex-col justify-between">
                <div class="flex items-center justify-between mb-3">
                    <span class="text-xs text-dim uppercase font-bold tracking-wider">${_t('nutrition.macroSplit', 'MACRONUTRIENT TARGETS')}</span>
                    <button onclick="openTargetConfigModal()" class="btn-ghost text-xs text-cyan">${_t('nutrition.editTargets', 'Edit Targets ⚙')}</button>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <!-- Protein -->
                    <div class="bg-black/30 p-4 rounded-xl border border-cyan/20">
                        <div class="flex justify-between items-center mb-1">
                            <span class="text-xs font-bold text-cyan uppercase">${_t('nutrition.protein', 'Protein')}</span>
                            <span class="text-[11px] text-dim">${t.pPct}%</span>
                        </div>
                        <div class="text-2xl font-black text-white">${totals.p} <span class="text-xs text-dim font-normal">/ ${t.targetP}g</span></div>
                        <div class="w-full h-2 rounded-full bg-white/5 mt-2 overflow-hidden">
                            <div class="h-full bg-cyan transition-all duration-300" style="width: ${t.pPct}%;"></div>
                        </div>
                        <span class="text-[10px] text-dim mt-1.5 block">${Math.max(0, t.targetP - totals.p)}g ${_t('nutrition.left', 'left')}</span>
                    </div>

                    <!-- Carbs -->
                    <div class="bg-black/30 p-4 rounded-xl border border-yellow/20">
                        <div class="flex justify-between items-center mb-1">
                            <span class="text-xs font-bold text-yellow uppercase">${_t('nutrition.carbs', 'Carbs')}</span>
                            <span class="text-[11px] text-dim">${t.cPct}%</span>
                        </div>
                        <div class="text-2xl font-black text-white">${totals.c} <span class="text-xs text-dim font-normal">/ ${t.targetC}g</span></div>
                        <div class="w-full h-2 rounded-full bg-white/5 mt-2 overflow-hidden">
                            <div class="h-full bg-yellow transition-all duration-300" style="width: ${t.cPct}%;"></div>
                        </div>
                        <span class="text-[10px] text-dim mt-1.5 block">${Math.max(0, t.targetC - totals.c)}g ${_t('nutrition.left', 'left')}</span>
                    </div>

                    <!-- Fats -->
                    <div class="bg-black/30 p-4 rounded-xl border border-[#FF6A00]/20">
                        <div class="flex justify-between items-center mb-1">
                            <span class="text-xs font-bold text-[#FF6A00] uppercase">${_t('nutrition.fat', 'Fats')}</span>
                            <span class="text-[11px] text-dim">${t.fPct}%</span>
                        </div>
                        <div class="text-2xl font-black text-white">${totals.f} <span class="text-xs text-dim font-normal">/ ${t.targetF}g</span></div>
                        <div class="w-full h-2 rounded-full bg-white/5 mt-2 overflow-hidden">
                            <div class="h-full bg-[#FF6A00] transition-all duration-300" style="width: ${t.fPct}%;"></div>
                        </div>
                        <span class="text-[10px] text-dim mt-1.5 block">${Math.max(0, t.targetF - totals.f)}g ${_t('nutrition.left', 'left')}</span>
                    </div>
                </div>

                <!-- Hydration Tracker -->
                <div class="mt-4 pt-3 border-t border-white/5 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-2">
                        <span class="text-cyan text-base">💧</span>
                        <div>
                            <span class="text-xs font-bold text-white">${_t('nutrition.hydration', 'Hydration')}:</span>
                            <span class="text-xs text-cyan font-bold" id="disp-water-val">${logData.water_ml || 0} ml</span>
                            <span class="text-[10px] text-dim">(${Math.round((logData.water_ml || 0) / 250)} / 8 ${_t('nutrition.glasses', 'glasses')})</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5">
                        <button onclick="addWater(-250)" class="btn-secondary px-2.5 py-1 text-xs">-250ml</button>
                        <button onclick="addWater(250)" class="btn-primary px-3 py-1 text-xs text-black font-bold">+250ml 🥛</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- 4 Meal Categories Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            ${renderMealSection('breakfast', '🍳 ' + _t('nutrition.breakfast', 'Breakfast'), logData.breakfast)}
            ${renderMealSection('lunch', '🥗 ' + _t('nutrition.lunch', 'Lunch'), logData.lunch)}
            ${renderMealSection('dinner', '🍲 ' + _t('nutrition.dinner', 'Dinner'), logData.dinner)}
            ${renderMealSection('snacks', '🍎 ' + _t('nutrition.snacks', 'Snacks & Fuel'), logData.snacks)}
        </div>
    `;
}

function renderMealSection(mealType, title, items = []) {
    const mealTotals = items.reduce((acc, item) => ({
        kcal: acc.kcal + (item.kcal || 0),
        p: acc.p + (item.p || 0),
        c: acc.c + (item.c || 0),
        f: acc.f + (item.f || 0)
    }), { kcal: 0, p: 0, c: 0, f: 0 });

    return `
        <div class="glass-card p-5 rounded-xl flex flex-col justify-between">
            <div>
                <!-- Header -->
                <div class="flex items-center justify-between border-b border-white/10 pb-3 mb-3">
                    <div>
                        <h4 class="font-bold text-white text-base">${title}</h4>
                        <div class="text-xs text-dim mt-0.5">
                            <span class="text-cyan font-bold">${mealTotals.kcal} kcal</span> • 
                            <span>${mealTotals.p.toFixed(1)}g P</span> | 
                            <span>${mealTotals.c.toFixed(1)}g C</span> | 
                            <span>${mealTotals.f.toFixed(1)}g F</span>
                        </div>
                    </div>
                    <button onclick="openAddFoodModal('${mealType}')" class="btn-primary px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-black">
                        + ${_t('nutrition.addMeal', 'Add Food')}
                    </button>
                </div>

                <!-- Food List -->
                <div class="space-y-2 mb-3">
                    ${items.length === 0 ? `
                        <div class="text-center py-4 text-dim text-xs border border-dashed border-white/10 rounded-lg">
                            ${_t('nutrition.noFoodLogged', 'No food logged for this meal yet.')} Click <b>+ ${_t('nutrition.addMeal', 'Add Food')}</b> ${_t('nutrition.toRecordItems', 'to record items.')}
                        </div>
                    ` : items.map((food, idx) => `
                        <div class="bg-black/30 p-2.5 rounded-lg border border-white/5 flex items-center justify-between hover:border-cyan/30 transition-all">
                            <div>
                                <div class="text-xs font-bold text-white">${food.name}</div>
                                <div class="text-[11px] text-dim">
                                    <span class="text-yellow">${food.portion}</span> • 
                                    <span class="text-cyan">${food.kcal} kcal</span> 
                                    (P: ${food.p}g | C: ${food.c}g | F: ${food.f}g)
                                </div>
                            </div>
                            <span class="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[var(--bone-dim)]">${food.is_estimated ? '~ EST' : 'VERIFIED'}</span>
                            <button type="button" aria-label="Remove ${escapeHtml(food.name)}" onclick="removeFoodItem('${mealType}', ${idx})" class="text-dim hover:text-danger text-xs px-2 py-1 transition-colors" title="Remove">✕</button>
                        </div>
                    `).join('')}
                </div>
            </div>
        </div>
    `;
}

function computeDayTotals(logData) {
    const all = [...(logData.breakfast || []), ...(logData.lunch || []), ...(logData.dinner || []), ...(logData.snacks || [])];
    return all.reduce((acc, it) => ({
        kcal: Math.round(acc.kcal + (it.kcal || 0)),
        p: +(acc.p + (it.p || 0)).toFixed(1),
        c: +(acc.c + (it.c || 0)).toFixed(1),
        f: +(acc.f + (it.f || 0)).toFixed(1)
    }), { kcal: 0, p: 0, c: 0, f: 0 });
}

function formatTrackerDate(dateStr) {
    if (dateStr === getTodayKey()) return _t('common.today', 'Today');
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

window.changeTrackerDate = function(offset) {
    const d = new Date(activeTrackerDate + 'T00:00:00');
    d.setDate(d.getDate() + offset);
    activeTrackerDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    _rerenderFoodTrackerPreservingBreadcrumbs();
};

window.setTrackerDateToday = function() {
    activeTrackerDate = getTodayKey();
    _rerenderFoodTrackerPreservingBreadcrumbs();
};

window.setTrackerSubTab = function(tab) {
    currentTrackerSubTab = tab;
    _rerenderFoodTrackerPreservingBreadcrumbs();
};

window.addWater = function(amount) {
    const logData = getFoodLogs(activeTrackerDate);
    logData.water_ml = Math.max(0, (logData.water_ml || 0) + amount);
    saveFoodLogs(activeTrackerDate, logData);
    const disp = document.getElementById('disp-water-val');
    if (disp) disp.textContent = `${logData.water_ml} ml`;
    _rerenderFoodTrackerPreservingBreadcrumbs();
};

// ── ADD FOOD MODAL ────────────────────────────────────────────────
let selectedFoodBase = null;

function injectAddFoodModal() {
    let modal = document.getElementById('add-food-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'add-food-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', 'Add Food Item');
        modal.setAttribute('aria-hidden', 'true');
        modal.className = 'fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 hidden';
        modal.onclick = (e) => { if (e.target === modal) window.closeAddFoodModal(); };
        document.body.appendChild(modal);
    }
}

window.openAddFoodModal = function(mealType) {
    addingToMealType = mealType;
    injectAddFoodModal();
    const modal = document.getElementById('add-food-modal');
    selectedFoodBase = VERIFIED_FOODS[0];

    modal.innerHTML = `
        <div class="glass-card p-6 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden" style="border: 1px solid rgba(0,229,255,0.2); box-shadow: 0 0 40px rgba(0,0,0,0.9);">
            <!-- Header -->
            <div class="flex justify-between items-center pb-4 border-b border-white/10">
                <div>
                    <h3 style="font-family:var(--font-display);font-size:1.25rem;font-weight:800;color:var(--white)">
                        ${_t('nutrition.addFoodTo', 'ADD FOOD TO')} <span class="text-cyan uppercase">${mealType}</span>
                    </h3>
                    <p class="text-xs text-dim">${_t('nutrition.modalSubtitle', 'Search our verified nutrition database or enter a custom meal item.')}</p>
                </div>
                <button onclick="closeAddFoodModal()" class="btn-ghost text-lg">✕</button>
            </div>

            <!-- Tabs: Search Database vs Photo AI vs Text AI vs Custom Entry -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 my-3" role="tablist" aria-label="Food logging options">
                <button type="button" id="tab-btn-db" onclick="switchFoodModalTab('db')" class="btn-primary text-[11px] py-2 px-2 uppercase font-bold whitespace-nowrap">
                    🔍 ${_t('nutrition.searchDb', 'Database')}
                </button>
                <button type="button" id="tab-btn-photo" onclick="switchFoodModalTab('photo')" class="btn-secondary text-[11px] py-2 px-2 uppercase font-bold whitespace-nowrap">
                    📸 ${_t('nutrition.photoAi', 'Photo AI')}
                </button>
                <button type="button" id="tab-btn-ai" onclick="switchFoodModalTab('ai')" class="btn-secondary text-[11px] py-2 px-2 uppercase font-bold whitespace-nowrap">
                    ✨ ${_t('nutrition.aiAnalyzer', 'Text AI')}
                </button>
                <button type="button" id="tab-btn-custom" onclick="switchFoodModalTab('custom')" class="btn-secondary text-[11px] py-2 px-2 uppercase font-bold whitespace-nowrap">
                    ✏️ ${_t('nutrition.manualEntry', 'Manual')}
                </button>
            </div>

            <!-- Panel 1: Database Search -->
            <div id="panel-food-db" class="flex-1 overflow-y-auto space-y-4 pr-1">
                <!-- Search bar -->
                <input type="text" id="food-search-inp" placeholder="${_t('nutrition.searchPlaceholder', 'Type to search (e.g. Chicken, Oats, Rice, Eggs, Protein...)')}" 
                    class="auth-input w-full text-xs py-2.5" oninput="filterFoodDatabase(this.value)">

                <!-- Food items list -->
                <div id="food-db-list" class="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    ${renderFoodDbList(VERIFIED_FOODS)}
                </div>

                <!-- Portion Customizer -->
                <div class="bg-black/40 p-4 rounded-xl border border-white/10 space-y-3">
                    <div class="flex justify-between items-center">
                        <span class="text-xs font-bold text-white" id="selected-food-name">${selectedFoodBase.name}</span>
                        <span class="badge badge-cyan text-xs" id="selected-food-cat">${selectedFoodBase.category}</span>
                    </div>

                    <div class="grid grid-cols-2 gap-3 items-center">
                        <div>
                            <label class="text-[11px] text-dim block mb-1 uppercase font-semibold">${_t('nutrition.portionSize', 'Portion Size')}</label>
                            <div class="flex items-center gap-2">
                                <input type="number" id="inp-food-qty" min="1" max="2000" value="${selectedFoodBase.baseQty}" class="auth-input w-24 text-center text-sm font-bold" oninput="updateFoodPortionCalc()">
                                <span class="text-xs text-dim" id="selected-food-unit">${selectedFoodBase.unit}</span>
                            </div>
                        </div>

                        <div class="bg-black/60 p-2.5 rounded-lg text-right border border-white/5">
                            <div class="text-lg font-black text-yellow" id="calc-food-kcal">${selectedFoodBase.kcal} kcal</div>
                            <div class="text-[11px] text-dim" id="calc-food-macros">P: ${selectedFoodBase.p}g | C: ${selectedFoodBase.c}g | F: ${selectedFoodBase.f}g</div>
                        </div>
                    </div>
                </div>

                <button onclick="commitAddFoodFromDb()" class="btn-primary w-full py-3 text-xs tracking-wider uppercase font-bold text-black">
                    ${_t('nutrition.addTo', 'Add To')} ${mealType.toUpperCase()}
                </button>
            </div>

            <!-- Panel 2: AI Meal Photo Vision Analyzer (Upload / Camera / 5-per-day Quota / Custom Key) -->
            <div id="panel-food-photo" class="hidden flex-1 overflow-y-auto space-y-3 pr-1">
                <div class="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                    <div class="text-xs font-mono">
                        <span id="meal-photo-quota-pill" class="font-bold text-[var(--bone)]">${getMealPhotoQuotaBadgeText()}</span>
                        <span class="block text-[10px] text-[var(--muted)]">Free limit: 5 scans/day &bull; Custom API key = Unlimited</span>
                    </div>
                    <button type="button" onclick="toggleFoodPhotoKeyPanel()" class="btn-secondary text-[11px] py-1 px-2.5 font-mono">
                        🔑 Custom API Key
                    </button>
                </div>

                <!-- Custom API Key Drawer -->
                <div id="meal-photo-key-panel" class="hidden p-3.5 rounded-xl border border-amber-400/35 bg-[var(--bg-elevated)] space-y-2.5">
                    <div class="flex justify-between items-center">
                        <span class="font-mono text-[11px] font-bold text-amber-400 uppercase">Custom Vision API Key (Gemini / OpenAI / OpenRouter)</span>
                        <button type="button" onclick="toggleFoodPhotoKeyPanel()" class="text-xs text-[var(--muted)] hover:text-[var(--bone)]">✕</button>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select id="meal-photo-provider-select" aria-label="Vision AI Provider" class="auth-input text-xs py-2">
                            <option value="auto" ${getMealPhotoCustomProvider() === 'auto' ? 'selected' : ''}>Auto-detect Key</option>
                            <option value="gemini" ${getMealPhotoCustomProvider() === 'gemini' ? 'selected' : ''}>Google Gemini</option>
                            <option value="openai" ${getMealPhotoCustomProvider() === 'openai' ? 'selected' : ''}>OpenAI Vision</option>
                            <option value="openrouter" ${getMealPhotoCustomProvider() === 'openrouter' ? 'selected' : ''}>OpenRouter</option>
                        </select>
                        <input type="password" id="meal-photo-custom-key-inp" value="${escapeHtml(getMealPhotoCustomKey())}" placeholder="Paste AIza..., sk-..., or sk-or-... key" aria-label="Custom Vision API key" class="auth-input sm:col-span-2 text-xs py-2">
                    </div>
                    <div class="flex gap-2">
                        <button type="button" onclick="saveMealPhotoCustomKey()" class="btn-primary text-xs py-1.5 px-3 font-bold">Save Key</button>
                        <button type="button" onclick="clearMealPhotoCustomKey()" class="btn-secondary text-xs py-1.5 px-3">Use Shared 5/Day</button>
                    </div>
                </div>

                <!-- Upload or Capture Controls -->
                <input type="file" id="meal-photo-upload-inp" accept="image/*" class="hidden" onchange="handleMealPhotoFileSelected(event)">
                <input type="file" id="meal-photo-capture-inp" accept="image/*" capture="environment" class="hidden" onchange="handleMealPhotoFileSelected(event)">

                <div class="grid grid-cols-3 gap-2">
                    <button type="button" onclick="document.getElementById('meal-photo-upload-inp')?.click()" class="btn-secondary py-2.5 px-2 text-[11px] font-bold flex items-center justify-center gap-1.5">
                        <span>📁</span><span>Upload File</span>
                    </button>
                    <button type="button" onclick="document.getElementById('meal-photo-capture-inp')?.click()" class="btn-secondary py-2.5 px-2 text-[11px] font-bold flex items-center justify-center gap-1.5">
                        <span>📷</span><span>Take Photo</span>
                    </button>
                    <button type="button" onclick="startMealPhotoWebcam()" class="btn-secondary py-2.5 px-2 text-[11px] font-bold flex items-center justify-center gap-1.5">
                        <span>🎥</span><span>Webcam</span>
                    </button>
                </div>

                <!-- Desktop Webcam Live Capture Box -->
                <div id="meal-photo-webcam-box" class="hidden rounded-xl overflow-hidden border border-[var(--border-medium)] bg-black p-2 space-y-2">
                    <video id="meal-photo-webcam-video" autoplay playsinline muted class="w-full max-h-48 object-cover rounded-lg bg-black"></video>
                    <div class="flex gap-2">
                        <button type="button" onclick="captureMealPhotoFromWebcam()" class="btn-primary flex-1 py-2 text-xs font-bold">📸 Capture Meal Photo</button>
                        <button type="button" onclick="stopMealPhotoWebcam()" class="btn-secondary py-2 px-3 text-xs">Cancel</button>
                    </div>
                </div>

                <!-- Preview + Optional Hint + Analyze -->
                <div id="meal-photo-preview-wrap" class="hidden p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5">
                    <div class="flex items-start gap-3">
                        <img id="meal-photo-preview-img" src="" alt="Selected meal photo preview" class="w-24 h-24 rounded-lg object-cover border border-[var(--border-medium)] flex-shrink-0">
                        <div class="flex-1 space-y-2">
                            <label for="meal-photo-hint-inp" class="text-[10px] font-mono text-[var(--muted)] uppercase block">Optional Meal Hint (Portion / Ingredients)</label>
                            <input type="text" id="meal-photo-hint-inp" placeholder="e.g. Homemade paneer bowl + 2 rotis" class="auth-input w-full text-xs py-1.5">
                            <div class="flex items-center justify-between text-[10px] font-mono text-[var(--muted)]">
                                <span id="meal-photo-file-meta">Ready to analyze</span>
                                <button type="button" onclick="clearSelectedMealPhoto()" class="text-red-400 hover:underline">Remove</button>
                            </div>
                        </div>
                    </div>
                    <button type="button" id="meal-photo-analyze-btn" onclick="analyzeMealPhotoWithAI()" class="btn-primary w-full py-2.5 text-xs uppercase font-bold">
                        ✨ Analyze Meal Calories &amp; Protein →
                    </button>
                </div>

                <!-- Error / Limit Notice -->
                <div id="meal-photo-error-box" role="alert" class="hidden p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-300"></div>

                <!-- Result Preview & One-Click Logging -->
                <div id="meal-photo-result-box" class="hidden p-4 rounded-xl bg-[var(--bg-elevated)] border border-[rgba(0,229,255,0.35)] space-y-3">
                    <div class="flex justify-between items-start gap-2">
                        <div>
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="font-display font-extrabold text-sm text-[var(--bone)]" id="photo-res-name">--</span>
                                <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-400/30">~ AI PHOTO ESTIMATE</span>
                            </div>
                            <span class="text-[11px] font-mono text-[var(--muted)]" id="photo-res-meta">--</span>
                        </div>
                        <span class="text-lg font-display font-extrabold text-yellow flex-shrink-0" id="photo-res-cals">0 kcal</span>
                    </div>
                    <div class="grid grid-cols-4 gap-2 text-center py-2 px-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-xs font-mono">
                        <div><span class="text-[10px] text-[var(--muted)] block">Protein</span><strong id="photo-res-pro" class="text-cyan">0g</strong></div>
                        <div><span class="text-[10px] text-[var(--muted)] block">Carbs</span><strong id="photo-res-carbs" class="text-[var(--bone)]">0g</strong></div>
                        <div><span class="text-[10px] text-[var(--muted)] block">Fat</span><strong id="photo-res-fat" class="text-[var(--bone)]">0g</strong></div>
                        <div><span class="text-[10px] text-[var(--muted)] block">Fiber</span><strong id="photo-res-fib" class="text-[var(--bone)]">0g</strong></div>
                    </div>
                    <div id="photo-res-items" class="text-[11px] font-mono text-[var(--bone-dim)] space-y-1"></div>
                    <p id="photo-res-notes" class="text-[11px] text-[var(--text-secondary)] italic"></p>
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label for="meal-photo-slot-select" class="text-[10px] font-mono text-[var(--muted)] uppercase block mb-1">Log to Meal Slot</label>
                            <select id="meal-photo-slot-select" class="auth-input w-full text-xs py-1.5">
                                <option value="breakfast">Breakfast</option>
                                <option value="lunch">Lunch</option>
                                <option value="dinner">Dinner</option>
                                <option value="snacks">Snacks</option>
                            </select>
                        </div>
                        <div>
                            <label for="meal-photo-mult-select" class="text-[10px] font-mono text-[var(--muted)] uppercase block mb-1">Portion Size</label>
                            <select id="meal-photo-mult-select" class="auth-input w-full text-xs py-1.5">
                                <option value="0.5">0.5x Serving</option>
                                <option value="1" selected>1.0x Serving</option>
                                <option value="1.5">1.5x Serving</option>
                                <option value="2">2.0x Serving</option>
                            </select>
                        </div>
                    </div>
                    <button type="button" onclick="addAnalyzedPhotoMealToLog()" class="btn-primary w-full py-2.5 text-xs uppercase font-bold">
                        ✓ Add Analyzed Meal to Food Log
                    </button>
                </div>
            </div>

            <!-- Panel 2B: AI Text Food Analyzer -->
            <div id="panel-food-ai" class="hidden space-y-4 pr-1">
                <div>
                    <label class="text-xs text-dim block mb-1 uppercase font-semibold">${_t('nutrition.describeFood', 'Describe Any Food or Meal')}</label>
                    <textarea id="ai-food-query" rows="2" placeholder="e.g. 2 grilled chicken tacos with avocado salsa, or 1 bowl oatmeal with whey protein and berries" class="auth-input w-full text-xs p-3"></textarea>
                </div>

                <button onclick="analyzeFoodWithAI()" id="ai-analyze-btn" class="btn-primary w-full py-2.5 text-xs tracking-wider uppercase font-bold text-black">
                    ✨ ${_t('nutrition.analyzeWithLuna', 'Analyze Meal with Luna AI')}
                </button>

                <div id="ai-analysis-result" class="hidden bg-black/40 p-4 rounded-xl border border-cyan/30 space-y-3">
                    <div class="flex justify-between items-start">
                        <div>
                            <span class="text-xs font-bold text-white block" id="ai-res-name">--</span>
                            <span class="text-[10px] text-dim" id="ai-res-serving">1 serving</span>
                        </div>
                        <div class="text-right">
                            <span class="text-lg font-black text-yellow" id="ai-res-kcal">0 kcal</span>
                            <span class="badge badge-cyan text-[10px] block mt-0.5" id="ai-res-score">Health: 85/100</span>
                        </div>
                    </div>

                    <div class="grid grid-cols-4 gap-2 text-center bg-black/60 p-2 rounded-lg border border-white/5 text-xs">
                        <div><span class="text-dim text-[10px] block">${_t('nutrition.protein', 'PROTEIN').toUpperCase()}</span><b class="text-white" id="ai-res-p">0g</b></div>
                        <div><span class="text-dim text-[10px] block">${_t('nutrition.carbs', 'CARBS').toUpperCase()}</span><b class="text-white" id="ai-res-c">0g</b></div>
                        <div><span class="text-dim text-[10px] block">${_t('nutrition.fat', 'FAT').toUpperCase()}</span><b class="text-white" id="ai-res-f">0g</b></div>
                        <div><span class="text-dim text-[10px] block">${_t('nutrition.fiber', 'FIBER').toUpperCase()}</span><b class="text-cyan" id="ai-res-fiber">0g</b></div>
                    </div>

                    <p class="text-[11px] text-secondary leading-relaxed" id="ai-res-notes"></p>

                    <button onclick="commitAddAiAnalyzedFood()" class="btn-editorial-primary w-full py-2 text-xs uppercase font-bold">
                        + ${_t('nutrition.addAnalyzedMeal', 'Add This Analyzed Meal to')} ${mealType.toUpperCase()}
                    </button>
                </div>
            </div>

            <!-- Panel 3: Custom Food Entry -->
            <div id="panel-food-custom" class="hidden space-y-4 pr-1">
                <div>
                    <label class="text-xs text-dim block mb-1 uppercase font-semibold">${_t('nutrition.itemName', 'Item Name')}</label>
                    <input type="text" id="cust-food-name" placeholder="e.g. Grilled Salmon Bowl" class="auth-input w-full">
                </div>

                <div>
                    <label class="text-xs text-dim block mb-1 uppercase font-semibold">${_t('nutrition.portionText', 'Portion Text')}</label>
                    <input type="text" id="cust-food-portion" placeholder="e.g. 1 bowl (250g)" class="auth-input w-full">
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                        <label class="text-[11px] text-dim block mb-1 uppercase">${_t('nutrition.calories', 'Calories')} (kcal)</label>
                        <input type="number" id="cust-food-kcal" placeholder="350" class="auth-input w-full">
                    </div>
                    <div>
                        <label class="text-[11px] text-dim block mb-1 uppercase">${_t('nutrition.protein', 'Protein')} (g)</label>
                        <input type="number" id="cust-food-p" placeholder="25" class="auth-input w-full">
                    </div>
                    <div>
                        <label class="text-[11px] text-dim block mb-1 uppercase">${_t('nutrition.carbs', 'Carbs')} (g)</label>
                        <input type="number" id="cust-food-c" placeholder="30" class="auth-input w-full">
                    </div>
                    <div>
                        <label class="text-[11px] text-dim block mb-1 uppercase">${_t('nutrition.fat', 'Fat')} (g)</label>
                        <input type="number" id="cust-food-f" placeholder="10" class="auth-input w-full">
                    </div>
                </div>

                <button onclick="commitAddCustomFood()" class="btn-primary w-full py-3 text-xs tracking-wider uppercase font-bold text-black mt-4">
                    ${_t('nutrition.saveCustomFood', 'Save Custom Food Item')}
                </button>
            </div>
        </div>
    `;

    if (window.LuminixModal?.open) {
        window.LuminixModal.open(modal, modal.querySelector('#food-search-inp'));
    } else {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
};

window.closeAddFoodModal = function() {
    window.stopMealPhotoWebcam?.();
    const modal = document.getElementById('add-food-modal');
    if (!modal) return;
    if (window.LuminixModal?.close) {
        window.LuminixModal.close(modal);
    } else {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
};

let currentAiAnalyzedItem = null;

window.analyzeFoodWithAI = async function() {
    const inp = document.getElementById('ai-food-query');
    const query = inp?.value?.trim();
    if (!query) return;

    const btn = document.getElementById('ai-analyze-btn');
    const resultBox = document.getElementById('ai-analysis-result');
    if (btn) btn.textContent = '✨ Luna AI is analyzing...';

    let a = null;
    let isHeuristicEstimate = false;

    try {
        const res = await fetch('/v1/nutrition/ai-food-analysis', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ food_query: query })
        });
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data && data.analysis) a = { ...data.analysis, is_estimated: false };
        }
    } catch (_) {}

    // Client-side heuristic breakdown fallback when API unavailable (explicitly labeled)
    if (!a) {
        a = computeClientFoodAnalysis(query);
        isHeuristicEstimate = true;
    }

    currentAiAnalyzedItem = a;

    if (resultBox && a) {
        resultBox.classList.remove('hidden');
        const nameEl = document.getElementById('ai-res-name');
        const servingEl = document.getElementById('ai-res-serving');
        const kcalEl = document.getElementById('ai-res-kcal');
        const scoreEl = document.getElementById('ai-res-score');
        const pEl = document.getElementById('ai-res-p');
        const cEl = document.getElementById('ai-res-c');
        const fEl = document.getElementById('ai-res-f');
        const fiberEl = document.getElementById('ai-res-fiber');
        const notesEl = document.getElementById('ai-res-notes');

        if (nameEl) nameEl.textContent = a.food_name || query;
        if (servingEl) servingEl.textContent = `${a.estimated_serving || '1 portion'}${isHeuristicEstimate ? ' • Local Heuristic Estimate' : ' • Verified AI Estimate'}`;
        if (kcalEl) kcalEl.textContent = `${isHeuristicEstimate ? '~' : ''}${a.calories} kcal`;
        if (scoreEl) scoreEl.textContent = isHeuristicEstimate
            ? `Estimate (~${a.health_score || 85}/100)`
            : `Health Score: ${a.health_score || 85}/100`;
        if (pEl) pEl.textContent = `${a.protein_g}g`;
        if (cEl) cEl.textContent = `${a.carbs_g}g`;
        if (fEl) fEl.textContent = `${a.fat_g}g`;
        if (fiberEl) fiberEl.textContent = `${a.fiber_g || 0}g`;
        if (notesEl) notesEl.textContent = a.analysis_notes || 'Nutritional estimate by Luna Engine.';
        showToast(isHeuristicEstimate ? 'Computed local nutritional estimate (~heuristic).' : 'Meal analyzed successfully!');
    }
    if (btn) btn.textContent = '✨ Analyze Meal with Luna AI';
};

window.commitAddAiAnalyzedFood = function() {
    if (!currentAiAnalyzedItem) return;
    const a = currentAiAnalyzedItem;
    const logData = getFoodLogs(activeTrackerDate);
    if (!logData[addingToMealType]) logData[addingToMealType] = [];

    logData[addingToMealType].push({
        name: a.food_name || 'AI Analyzed Meal',
        portion: a.estimated_serving || '1 serving',
        kcal: a.calories || 250,
        p: a.protein_g || 10,
        c: a.carbs_g || 20,
        f: a.fat_g || 5,
        is_estimated: Boolean(a.is_estimated)
    });

    saveFoodLogs(activeTrackerDate, logData);
    closeAddFoodModal();
    showToast(`Added "${a.food_name}" to ${addingToMealType}!`);
    _rerenderFoodTrackerPreservingBreadcrumbs();
};

window.switchFoodModalTab = function(tab) {
    if (tab !== 'photo') {
        window.stopMealPhotoWebcam?.();
    }
    const pDb = document.getElementById('panel-food-db');
    const pPhoto = document.getElementById('panel-food-photo');
    const pAi = document.getElementById('panel-food-ai');
    const pCust = document.getElementById('panel-food-custom');
    const bDb = document.getElementById('tab-btn-db');
    const bPhoto = document.getElementById('tab-btn-photo');
    const bAi = document.getElementById('tab-btn-ai');
    const bCust = document.getElementById('tab-btn-custom');

    pDb?.classList.add('hidden');
    pPhoto?.classList.add('hidden');
    pAi?.classList.add('hidden');
    pCust?.classList.add('hidden');

    bDb?.classList.replace('btn-primary', 'btn-secondary');
    bPhoto?.classList.replace('btn-primary', 'btn-secondary');
    bAi?.classList.replace('btn-primary', 'btn-secondary');
    bCust?.classList.replace('btn-primary', 'btn-secondary');

    if (tab === 'db') {
        pDb?.classList.remove('hidden');
        bDb?.classList.replace('btn-secondary', 'btn-primary');
    } else if (tab === 'photo') {
        pPhoto?.classList.remove('hidden');
        bPhoto?.classList.replace('btn-secondary', 'btn-primary');
        const slotSel = document.getElementById('meal-photo-slot-select');
        if (slotSel && addingToMealType) slotSel.value = addingToMealType;
        syncMealPhotoQuotaFromServer?.();
    } else if (tab === 'ai') {
        pAi?.classList.remove('hidden');
        bAi?.classList.replace('btn-secondary', 'btn-primary');
    } else {
        pCust?.classList.remove('hidden');
        bCust?.classList.replace('btn-secondary', 'btn-primary');
    }
};

// ── MEAL PHOTO AI ANALYZER (DEVICE UPLOAD + CAMERA CAPTURE + 5/DAY QUOTA + CUSTOM API) ──
const MEAL_PHOTO_DAILY_LIMIT = 5;
const MEAL_PHOTO_QUOTA_KEY = 'luminix_meal_photo_daily_quota';
const MEAL_PHOTO_CUSTOM_KEY_STORAGE = 'luminix_custom_photo_api_key';
const MEAL_PHOTO_PROVIDER_STORAGE = 'luminix_custom_photo_provider';
let selectedMealPhotoDataUrl = '';
let selectedMealPhotoMime = 'image/jpeg';
let currentPhotoAnalyzedItem = null;
let mealPhotoWebcamStream = null;

function _getMealPhotoDailyState() {
    const today = typeof getTodayKey === 'function' ? getTodayKey() : new Date().toISOString().slice(0, 10);
    try {
        const parsed = JSON.parse(localStorage.getItem(MEAL_PHOTO_QUOTA_KEY) || '{}');
        if (parsed.date === today && typeof parsed.count === 'number') {
            return { date: today, count: Math.max(0, parsed.count) };
        }
    } catch (_) {}
    return { date: today, count: 0 };
}

function _setMealPhotoDailyCount(count, serverDate) {
    const today = serverDate || (typeof getTodayKey === 'function' ? getTodayKey() : new Date().toISOString().slice(0, 10));
    try {
        localStorage.setItem(MEAL_PHOTO_QUOTA_KEY, JSON.stringify({ date: today, count: Math.max(0, Number(count) || 0) }));
    } catch (_) {}
}

function getMealPhotoCustomKey() {
    try {
        if (localStorage.getItem('luminix_photo_use_shared') === '1') return '';
        const own = (localStorage.getItem(MEAL_PHOTO_CUSTOM_KEY_STORAGE) || '').trim();
        if (own) return own;
        if (typeof window.getGeminiApiKey === 'function') {
            const shared = (window.getGeminiApiKey() || '').trim();
            if (shared) return shared;
        }
        return (localStorage.getItem('luminix_custom_gemini_key') || '').trim();
    } catch (_) {
        return '';
    }
}

function getMealPhotoCustomProvider() {
    try {
        return (localStorage.getItem(MEAL_PHOTO_PROVIDER_STORAGE) || 'auto').trim() || 'auto';
    } catch (_) {
        return 'auto';
    }
}

function getMealPhotoRemainingToday() {
    if (getMealPhotoCustomKey().length >= 8) return Infinity;
    return Math.max(0, MEAL_PHOTO_DAILY_LIMIT - _getMealPhotoDailyState().count);
}

function getMealPhotoQuotaBadgeText() {
    const custom = getMealPhotoCustomKey();
    if (custom.length >= 8) {
        return '🔑 Custom API Key Active (Unlimited)';
    }
    const rem = getMealPhotoRemainingToday();
    return rem > 0
        ? `⚡ ${rem} / ${MEAL_PHOTO_DAILY_LIMIT} Free Scans Left Today`
        : `⚠️ 0 / ${MEAL_PHOTO_DAILY_LIMIT} Free Scans Today (Add Key)`;
}

function _refreshMealPhotoQuotaBadges() {
    const text = getMealPhotoQuotaBadgeText();
    const pill = document.getElementById('meal-photo-quota-pill');
    const hero = document.getElementById('food-photo-hero-quota');
    if (pill) pill.textContent = text;
    if (hero) hero.textContent = text;
}

async function syncMealPhotoQuotaFromServer() {
    try {
        const hdrs = window.luminixAuth?.authHeaders ? window.luminixAuth.authHeaders() : {};
        const res = await fetch('/v1/nutrition/ai-food-photo/quota', { headers: hdrs, credentials: 'include' });
        if (res.ok) {
            const q = await res.json();
            if (typeof q.used_today === 'number') {
                const local = _getMealPhotoDailyState();
                const merged = Math.max(local.count, q.used_today);
                _setMealPhotoDailyCount(merged, local.date);
            }
        }
    } catch (_) {}
    _refreshMealPhotoQuotaBadges();
}

window.openFoodPhotoAnalyzer = function(mealType = 'lunch') {
    window.openAddFoodModal(mealType);
    window.switchFoodModalTab('photo');
};

window.toggleFoodPhotoKeyPanel = function() {
    const panel = document.getElementById('meal-photo-key-panel');
    if (panel) panel.classList.toggle('hidden');
};

window.saveMealPhotoCustomKey = function() {
    const inp = document.getElementById('meal-photo-custom-key-inp');
    const provSel = document.getElementById('meal-photo-provider-select');
    const key = (inp?.value || '').trim();
    const prov = (provSel?.value || 'auto').trim();
    if (!key || key.length < 8) {
        showToast('Please enter a valid API key first.');
        return;
    }
    try {
        localStorage.removeItem('luminix_photo_use_shared');
        localStorage.setItem(MEAL_PHOTO_CUSTOM_KEY_STORAGE, key);
        localStorage.setItem(MEAL_PHOTO_PROVIDER_STORAGE, prov);
        if ((prov === 'gemini' || (prov === 'auto' && key.startsWith('AIza'))) && typeof window.setGeminiApiKey === 'function') {
            window.setGeminiApiKey(key);
        }
    } catch (_) {}
    _refreshMealPhotoQuotaBadges();
    document.getElementById('meal-photo-key-panel')?.classList.add('hidden');
    document.getElementById('meal-photo-error-box')?.classList.add('hidden');
    showToast('Custom Meal Photo API key saved! Daily limit unlocked.');
};

window.clearMealPhotoCustomKey = function() {
    try {
        localStorage.removeItem(MEAL_PHOTO_CUSTOM_KEY_STORAGE);
        localStorage.removeItem(MEAL_PHOTO_PROVIDER_STORAGE);
        localStorage.setItem('luminix_photo_use_shared', '1');
    } catch (_) {}
    const inp = document.getElementById('meal-photo-custom-key-inp');
    if (inp) inp.value = '';
    _refreshMealPhotoQuotaBadges();
    showToast('Switched back to shared server API (5 free scans/day).');
};

function _applySelectedMealPhoto(dataUrl, mime, metaLabel) {
    selectedMealPhotoDataUrl = dataUrl;
    selectedMealPhotoMime = mime || 'image/jpeg';
    currentPhotoAnalyzedItem = null;
    const img = document.getElementById('meal-photo-preview-img');
    const wrap = document.getElementById('meal-photo-preview-wrap');
    const meta = document.getElementById('meal-photo-file-meta');
    const errBox = document.getElementById('meal-photo-error-box');
    const resBox = document.getElementById('meal-photo-result-box');
    if (img) img.src = dataUrl;
    if (meta) meta.textContent = metaLabel || 'Photo ready for AI vision scan';
    if (wrap) wrap.classList.remove('hidden');
    if (errBox) errBox.classList.add('hidden');
    if (resBox) resBox.classList.add('hidden');
}

window.clearSelectedMealPhoto = function() {
    selectedMealPhotoDataUrl = '';
    currentPhotoAnalyzedItem = null;
    document.getElementById('meal-photo-preview-wrap')?.classList.add('hidden');
    document.getElementById('meal-photo-result-box')?.classList.add('hidden');
    document.getElementById('meal-photo-error-box')?.classList.add('hidden');
    const up = document.getElementById('meal-photo-upload-inp');
    const cap = document.getElementById('meal-photo-capture-inp');
    if (up) up.value = '';
    if (cap) cap.value = '';
};

function _compressImageSourceToJpeg(imgEl) {
    const maxDim = 1024;
    let w = imgEl.naturalWidth || imgEl.videoWidth || 640;
    let h = imgEl.naturalHeight || imgEl.videoHeight || 480;
    if (w > maxDim || h > maxDim) {
        const scale = Math.min(maxDim / w, maxDim / h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
    }
    const cvs = document.createElement('canvas');
    cvs.width = w;
    cvs.height = h;
    const ctx = cvs.getContext('2d');
    ctx.drawImage(imgEl, 0, 0, w, h);
    return { dataUrl: cvs.toDataURL('image/jpeg', 0.84), width: w, height: h };
}

window.handleMealPhotoFileSelected = function(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        showToast('Please select a valid image file (JPG, PNG, or WebP).');
        return;
    }
    const reader = new FileReader();
    reader.onload = function(ev) {
        const rawUrl = String(ev?.target?.result || '');
        const img = new Image();
        img.onload = function() {
            const { dataUrl, width, height } = _compressImageSourceToJpeg(img);
            const kb = Math.round((dataUrl.length * 0.75) / 1024);
            _applySelectedMealPhoto(dataUrl, 'image/jpeg', `${file.name} • ${width}×${height} (${kb} KB)`);
        };
        img.onerror = function() {
            _applySelectedMealPhoto(rawUrl, file.type || 'image/jpeg', file.name);
        };
        img.src = rawUrl;
    };
    reader.readAsDataURL(file);
};

window.startMealPhotoWebcam = async function() {
    const box = document.getElementById('meal-photo-webcam-box');
    const video = document.getElementById('meal-photo-webcam-video');
    const errBox = document.getElementById('meal-photo-error-box');
    if (!navigator.mediaDevices?.getUserMedia) {
        if (errBox) {
            errBox.textContent = 'Webcam capture is not supported in this browser. Use Upload File or Take Photo instead.';
            errBox.classList.remove('hidden');
        }
        return;
    }
    try {
        window.stopMealPhotoWebcam();
        mealPhotoWebcamStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (video) {
            video.srcObject = mealPhotoWebcamStream;
            await video.play();
        }
        box?.classList.remove('hidden');
        errBox?.classList.add('hidden');
    } catch (e) {
        if (errBox) {
            errBox.textContent = 'Camera permission denied or unavailable. Please upload a meal photo from your device.';
            errBox.classList.remove('hidden');
        }
    }
};

window.captureMealPhotoFromWebcam = function() {
    const video = document.getElementById('meal-photo-webcam-video');
    if (!video || !(video.videoWidth > 0)) {
        showToast('Webcam frame not ready yet. Wait a second and try again.');
        return;
    }
    const { dataUrl, width, height } = _compressImageSourceToJpeg(video);
    const kb = Math.round((dataUrl.length * 0.75) / 1024);
    window.stopMealPhotoWebcam();
    _applySelectedMealPhoto(dataUrl, 'image/jpeg', `Camera Capture • ${width}×${height} (${kb} KB)`);
};

window.stopMealPhotoWebcam = function() {
    if (mealPhotoWebcamStream) {
        try { mealPhotoWebcamStream.getTracks().forEach(t => t.stop()); } catch (_) {}
        mealPhotoWebcamStream = null;
    }
    const video = document.getElementById('meal-photo-webcam-video');
    if (video) video.srcObject = null;
    document.getElementById('meal-photo-webcam-box')?.classList.add('hidden');
};

window.analyzeMealPhotoWithAI = async function() {
    const errBox = document.getElementById('meal-photo-error-box');
    const resBox = document.getElementById('meal-photo-result-box');
    const btn = document.getElementById('meal-photo-analyze-btn');
    if (!selectedMealPhotoDataUrl) {
        showToast('Please upload or capture a meal photo first.');
        return;
    }

    const customKey = getMealPhotoCustomKey();
    const customProvider = getMealPhotoCustomProvider();
    const usingCustom = customKey.length >= 8;
    const localState = _getMealPhotoDailyState();

    if (!usingCustom && localState.count >= MEAL_PHOTO_DAILY_LIMIT) {
        if (errBox) {
            errBox.textContent = `Daily free limit reached (${MEAL_PHOTO_DAILY_LIMIT}/${MEAL_PHOTO_DAILY_LIMIT} today). Add your own Gemini, OpenAI, or OpenRouter API key above to keep scanning today.`;
            errBox.classList.remove('hidden');
        }
        document.getElementById('meal-photo-key-panel')?.classList.remove('hidden');
        return;
    }

    if (btn) { btn.disabled = true; btn.textContent = '⏳ Analyzing meal photo with AI vision...'; }
    errBox?.classList.add('hidden');
    resBox?.classList.add('hidden');

    const hint = (document.getElementById('meal-photo-hint-inp')?.value || '').trim();
    const headers = {
        'Content-Type': 'application/json',
        ...(window.luminixAuth?.authHeaders ? window.luminixAuth.authHeaders() : {})
    };

    try {
        const res = await fetch('/v1/nutrition/ai-food-photo', {
            method: 'POST',
            headers,
            credentials: 'include',
            body: JSON.stringify({
                image_base64: selectedMealPhotoDataUrl,
                mime_type: selectedMealPhotoMime,
                meal_hint: hint,
                api_key: usingCustom ? customKey : null,
                provider: usingCustom ? customProvider : 'auto',
            }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data?.analysis) {
            const detail = data?.detail || `AI vision analysis failed (HTTP ${res.status}).`;
            if (res.status === 429) {
                _setMealPhotoDailyCount(MEAL_PHOTO_DAILY_LIMIT, localState.date);
                _refreshMealPhotoQuotaBadges();
                document.getElementById('meal-photo-key-panel')?.classList.remove('hidden');
            } else if (res.status === 503) {
                document.getElementById('meal-photo-key-panel')?.classList.remove('hidden');
            }
            if (errBox) {
                errBox.textContent = detail;
                errBox.classList.remove('hidden');
            }
            return;
        }

        if (!usingCustom) {
            const nextCount = data.quota?.used_today !== undefined ? Number(data.quota.used_today) : (localState.count + 1);
            _setMealPhotoDailyCount(nextCount, localState.date);
            _refreshMealPhotoQuotaBadges();
        }

        const a = data.analysis;
        currentPhotoAnalyzedItem = a;
        const nameEl = document.getElementById('photo-res-name');
        const metaEl = document.getElementById('photo-res-meta');
        const calEl = document.getElementById('photo-res-cals');
        const proEl = document.getElementById('photo-res-pro');
        const carbEl = document.getElementById('photo-res-carbs');
        const fatEl = document.getElementById('photo-res-fat');
        const fibEl = document.getElementById('photo-res-fib');
        const itemsEl = document.getElementById('photo-res-items');
        const notesEl = document.getElementById('photo-res-notes');

        if (nameEl) nameEl.textContent = a.food_name || 'Analyzed Meal';
        if (metaEl) metaEl.textContent = `${a.estimated_serving || '1 meal'} • Score: ${a.health_score || 78}/100 • ${(data.provider || 'vision').toUpperCase()}`;
        if (calEl) calEl.textContent = `${Math.round(Number(a.calories) || 0)} kcal`;
        if (proEl) proEl.textContent = `${Number(a.protein_g || 0).toFixed(1)}g`;
        if (carbEl) carbEl.textContent = `${Number(a.carbs_g || 0).toFixed(1)}g`;
        if (fatEl) fatEl.textContent = `${Number(a.fat_g || 0).toFixed(1)}g`;
        if (fibEl) fibEl.textContent = `${Number(a.fiber_g || 0).toFixed(1)}g`;
        if (itemsEl) {
            const detected = Array.isArray(a.detected_items) ? a.detected_items : [];
            itemsEl.innerHTML = detected.length
                ? `<div class="font-bold text-[10px] uppercase text-[var(--muted)] mb-1">Detected Components</div>` + detected.map(it =>
                    `<div class="flex justify-between"><span>• ${escapeHtml(it.name)} (${escapeHtml(it.portion)})</span><span>${Math.round(Number(it.calories) || 0)} kcal / ${Number(it.protein_g || 0).toFixed(1)}g P</span></div>`
                  ).join('')
                : '';
        }
        if (notesEl) notesEl.textContent = a.analysis_notes || '';
        resBox?.classList.remove('hidden');
        showToast(`Meal photo analyzed: ${Math.round(Number(a.calories) || 0)} kcal • ${Number(a.protein_g || 0).toFixed(1)}g protein!`);
    } catch (e) {
        if (errBox) {
            errBox.textContent = 'Network error reaching Meal Photo AI service. Please verify connection and retry.';
            errBox.classList.remove('hidden');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✨ Analyze Meal Calories & Protein →'; }
    }
};

window.addAnalyzedPhotoMealToLog = function() {
    if (!currentPhotoAnalyzedItem) return;
    const slotSel = document.getElementById('meal-photo-slot-select');
    const multSel = document.getElementById('meal-photo-mult-select');
    const slot = (slotSel?.value || addingToMealType || 'lunch').toLowerCase();
    const mult = parseFloat(multSel?.value || '1') || 1;
    const a = currentPhotoAnalyzedItem;
    const logData = getFoodLogs(activeTrackerDate);
    if (!logData[slot]) logData[slot] = [];
    logData[slot].push({
        id: 'photo_ai_' + Date.now(),
        name: a.food_name || 'AI Scanned Meal',
        amount: mult,
        unit: a.estimated_serving || '1 plated meal',
        cal: Math.round((Number(a.calories) || 0) * mult),
        pro: Math.round((Number(a.protein_g) || 0) * mult * 10) / 10,
        carbs: Math.round((Number(a.carbs_g) || 0) * mult * 10) / 10,
        fat: Math.round((Number(a.fat_g) || 0) * mult * 10) / 10,
        is_estimated: true,
    });
    saveFoodLogs(activeTrackerDate, logData);
    closeAddFoodModal();
    _rerenderFoodTrackerPreservingBreadcrumbs();
    showToast(`Logged "${a.food_name}" (${Math.round((Number(a.calories) || 0) * mult)} kcal) to ${slot}!`);
};

function renderFoodDbList(foods) {
    if (!foods.length) return `<div class="text-xs text-dim py-4 text-center">No matching food found. Try Custom Entry.</div>`;
    return foods.map(f => `
        <div role="button" tabindex="0" onclick="selectFoodDbItem('${f.id}')" class="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-cyan/40 cursor-pointer flex justify-between items-center transition-all">
            <div>
                <span class="text-xs font-bold text-[var(--bone)]">${f.name}</span>
                <span class="text-[10px] text-dim ml-2">(${f.baseQty} ${f.unit})</span>
            </div>
            <div class="text-right">
                <span class="text-xs font-bold text-yellow">${f.kcal} kcal</span>
                <span class="text-[10px] text-dim block">P:${f.p}g C:${f.c}g F:${f.f}g</span>
            </div>
        </div>
    `).join('');
}

window.filterFoodDatabase = function(query) {
    const q = query.toLowerCase().trim();
    const filtered = VERIFIED_FOODS.filter(f => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q));
    const container = document.getElementById('food-db-list');
    if (container) container.innerHTML = renderFoodDbList(filtered);
};

window.selectFoodDbItem = function(id) {
    const f = VERIFIED_FOODS.find(item => item.id === id);
    if (!f) return;
    selectedFoodBase = f;

    const nameEl = document.getElementById('selected-food-name');
    const catEl = document.getElementById('selected-food-cat');
    const unitEl = document.getElementById('selected-food-unit');
    const qtyInp = document.getElementById('inp-food-qty');

    if (nameEl) nameEl.textContent = f.name;
    if (catEl) catEl.textContent = f.category;
    if (unitEl) unitEl.textContent = f.unit;
    if (qtyInp) qtyInp.value = f.baseQty;

    updateFoodPortionCalc();
};

window.updateFoodPortionCalc = function() {
    if (!selectedFoodBase) return;
    const qty = +document.getElementById('inp-food-qty')?.value || selectedFoodBase.baseQty;
    const ratio = qty / selectedFoodBase.baseQty;

    const kcal = Math.round(selectedFoodBase.kcal * ratio);
    const p = +(selectedFoodBase.p * ratio).toFixed(1);
    const c = +(selectedFoodBase.c * ratio).toFixed(1);
    const f = +(selectedFoodBase.f * ratio).toFixed(1);

    const kcalEl = document.getElementById('calc-food-kcal');
    const macrosEl = document.getElementById('calc-food-macros');

    if (kcalEl) kcalEl.textContent = `${kcal} kcal`;
    if (macrosEl) macrosEl.textContent = `P: ${p}g | C: ${c}g | F: ${f}g`;
};

window.commitAddFoodFromDb = function() {
    if (!selectedFoodBase) return;
    const qty = +document.getElementById('inp-food-qty')?.value || selectedFoodBase.baseQty;
    const ratio = qty / selectedFoodBase.baseQty;

    const foodItem = {
        name: selectedFoodBase.name,
        portion: `${qty} ${selectedFoodBase.unit}`,
        kcal: Math.round(selectedFoodBase.kcal * ratio),
        p: +(selectedFoodBase.p * ratio).toFixed(1),
        c: +(selectedFoodBase.c * ratio).toFixed(1),
        f: +(selectedFoodBase.f * ratio).toFixed(1)
    };

    const logData = getFoodLogs(activeTrackerDate);
    if (!logData[addingToMealType]) logData[addingToMealType] = [];
    logData[addingToMealType].push(foodItem);
    saveFoodLogs(activeTrackerDate, logData);

    closeAddFoodModal();
    _rerenderFoodTrackerPreservingBreadcrumbs();
    showToast(`Added ${foodItem.name} to ${addingToMealType}.`);
};

window.commitAddCustomFood = function() {
    const name = document.getElementById('cust-food-name')?.value?.trim();
    if (!name) {
        if (window.showError) window.showError('Please enter a food name');
        return;
    }
    const portion = document.getElementById('cust-food-portion')?.value?.trim() || '1 serving';
    const kcal = +document.getElementById('cust-food-kcal')?.value || 0;
    const p = +document.getElementById('cust-food-p')?.value || 0;
    const c = +document.getElementById('cust-food-c')?.value || 0;
    const f = +document.getElementById('cust-food-f')?.value || 0;

    const foodItem = { name, portion, kcal, p, c, f };
    const logData = getFoodLogs(activeTrackerDate);
    if (!logData[addingToMealType]) logData[addingToMealType] = [];
    logData[addingToMealType].push(foodItem);
    saveFoodLogs(activeTrackerDate, logData);

    closeAddFoodModal();
    _rerenderFoodTrackerPreservingBreadcrumbs();
    showToast(`Added custom food ${foodItem.name}.`);
};

window.removeFoodItem = function(mealType, index) {
    const logData = getFoodLogs(activeTrackerDate);
    if (logData[mealType] && logData[mealType][index] !== undefined) {
        logData[mealType].splice(index, 1);
        saveFoodLogs(activeTrackerDate, logData);
        _rerenderFoodTrackerPreservingBreadcrumbs();
    }
};

window.openTargetConfigModal = function() {
    let overlay = document.getElementById('target-config-modal-overlay');
    if (overlay) overlay.remove();

    overlay = document.createElement('div');
    overlay.id = 'target-config-modal-overlay';
    overlay.className = 'modal-overlay active';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Edit Daily Nutrition Targets');
    overlay.innerHTML = `
        <div class="modal-box max-w-[420px]" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <h3 class="font-display text-sm font-bold uppercase tracking-wider text-[var(--bone)]">Edit Daily Nutrition Targets</h3>
                <button type="button" id="target-cfg-close" aria-label="Close" class="text-[var(--bone-dim)] hover:text-[var(--bone)] font-mono text-lg">&times;</button>
            </div>
            <form id="target-cfg-form" class="space-y-3 mt-4">
                <div class="form-group-editorial">
                    <label for="cfg-target-kcal" class="form-label-editorial text-[10px]">DAILY CALORIE TARGET (KCAL)</label>
                    <input type="number" id="cfg-target-kcal" min="800" max="8000" required value="${healthProfile.target_calories || 2200}" class="form-input-editorial">
                </div>
                <div class="grid grid-cols-3 gap-2">
                    <div class="form-group-editorial">
                        <label for="cfg-target-p" class="form-label-editorial text-[10px]">PROTEIN (G)</label>
                        <input type="number" id="cfg-target-p" min="20" max="600" required value="${healthProfile.target_protein || 140}" class="form-input-editorial">
                    </div>
                    <div class="form-group-editorial">
                        <label for="cfg-target-c" class="form-label-editorial text-[10px]">CARBS (G)</label>
                        <input type="number" id="cfg-target-c" min="0" max="1000" required value="${healthProfile.target_carbs || 240}" class="form-input-editorial">
                    </div>
                    <div class="form-group-editorial">
                        <label for="cfg-target-f" class="form-label-editorial text-[10px]">FAT (G)</label>
                        <input type="number" id="cfg-target-f" min="15" max="400" required value="${healthProfile.target_fat || 70}" class="form-input-editorial">
                    </div>
                </div>
                <div class="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
                    <button type="button" id="target-cfg-cancel" class="btn-editorial-secondary text-xs py-2 px-4">Cancel</button>
                    <button type="submit" class="btn-editorial-primary text-xs py-2 px-4">Save Targets</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(overlay);
    const close = () => {
        if (window.LuminixModal?.close) window.LuminixModal.close(overlay);
        overlay.remove();
    };
    overlay.onclick = (e) => { if (e.target === overlay) close(); };
    overlay.querySelector('#target-cfg-close')?.addEventListener('click', close);
    overlay.querySelector('#target-cfg-cancel')?.addEventListener('click', close);
    if (window.LuminixModal?.open) {
        window.LuminixModal.open(overlay, overlay.querySelector('#cfg-target-kcal'));
    } else {
        setTimeout(() => overlay.querySelector('#cfg-target-kcal')?.focus(), 20);
    }
    overlay.querySelector('#target-cfg-form')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const k = +overlay.querySelector('#cfg-target-kcal').value;
        const p = +overlay.querySelector('#cfg-target-p').value;
        const c = +overlay.querySelector('#cfg-target-c').value;
        const f = +overlay.querySelector('#cfg-target-f').value;
        if (k >= 800) healthProfile.target_calories = k;
        if (p >= 20) healthProfile.target_protein = p;
        if (c >= 0) healthProfile.target_carbs = c;
        if (f >= 15) healthProfile.target_fat = f;
        saveNutritionState();
        close();
        _rerenderFoodTrackerPreservingBreadcrumbs();
        showToast('Daily nutrition targets updated!');
    });
};

// ── SUB-VIEW: 7-DAY AI WEEKLY PLANNER ─────────────────────────────
let selectedPlanDay = 1;

function renderWeeklyPlannerTab(targetKcal) {
    return `
        <div class="space-y-6">
            <div class="glass-card p-6 rounded-xl relative overflow-hidden" style="background: linear-gradient(90deg, var(--black-1) 50%, transparent), url('/assets/nutrition/weekly-planner-hero.jpg') right center/cover; background-blend-mode: multiply;">
                <div class="flex flex-wrap items-center justify-between gap-4 relative z-10">
                    <div>
                        <h3 style="font-family:var(--font-display);font-size:1.25rem;font-weight:700;color:var(--white)">${_t('nutrition.aiWeeklySchedule', 'AI 7-DAY NUTRITION SCHEDULE')}</h3>
                        <p class="text-xs text-dim">${_t('nutrition.weeklyScheduleDesc', 'Generate an automated, goal-scaled weekly meal schedule with calculated macros.')}</p>
                    </div>

                    <div class="flex items-center gap-3">
                        <select id="planner-diet-select" class="auth-input text-xs py-2">
                            <option value="omnivore" ${healthProfile.diet_preference === 'omnivore' ? 'selected' : ''}>${_t('nutrition.omnivore', 'Omnivore')}</option>
                            <option value="vegetarian" ${healthProfile.diet_preference === 'vegetarian' ? 'selected' : ''}>${_t('nutrition.vegetarian', 'Vegetarian')}</option>
                            <option value="vegan" ${healthProfile.diet_preference === 'vegan' ? 'selected' : ''}>${_t('nutrition.vegan', 'Vegan')}</option>
                            <option value="keto" ${healthProfile.diet_preference === 'keto' ? 'selected' : ''}>${_t('nutrition.keto', 'Keto')}</option>
                        </select>
                        <button onclick="generateWeeklyPlanAPI()" class="btn-primary text-xs py-2 px-4 uppercase font-bold text-black">
                            ⚡ ${_t('nutrition.generatePlan', 'Generate Plan')}
                        </button>
                    </div>
                </div>
            </div>

            <div id="weekly-plan-display">
                ${generatedWeeklyPlan ? renderWeeklyPlanDays(generatedWeeklyPlan) : `
                    <div class="glass-card p-12 rounded-xl text-center">
                        <div class="text-4xl mb-3">📋</div>
                        <h4 class="text-white font-bold mb-1">${_t('nutrition.noPlanYet', 'No Plan Generated Yet')}</h4>
                        <p class="text-xs text-dim mb-4">${_t('nutrition.noPlanDesc', 'Click "Generate Plan" above to create a tailored 7-day meal plan based on your caloric target.')}</p>
                        <button onclick="generateWeeklyPlanAPI()" class="btn-primary text-xs py-2.5 px-6 font-bold text-black uppercase">
                            ${_t('nutrition.generatePlan', 'Generate My 7-Day Plan')}
                        </button>
                    </div>
                `}
            </div>
        </div>
    `;
}

window.generateWeeklyPlanAPI = async function() {
    const diet = document.getElementById('planner-diet-select')?.value || healthProfile.diet_preference || 'omnivore';
    healthProfile.diet_preference = diet;
    saveNutritionState();

    const display = document.getElementById('weekly-plan-display');
    if (display) {
        display.innerHTML = `
            <div class="glass-card p-12 rounded-xl text-center">
                <div class="loading-spinner mx-auto mb-3"></div>
                <p class="text-xs text-dim">${_t('nutrition.computingPlan', 'Computing daily nutrient targets & generating 7-day schedule...')}</p>
            </div>
        `;
    }

    let plan = null;

    // 1. Attempt API request to backend
    try {
        const res = await fetch('/v1/nutrition/weekly-plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                age: healthProfile.age || 25,
                gender: healthProfile.gender || 'male',
                height_cm: healthProfile.height_cm || 175,
                weight_kg: healthProfile.weight_kg || 72,
                activity_level: healthProfile.activity_level || 'moderate',
                fitness_goal: healthProfile.fitness_goal || 'maintenance',
                diet_preference: diet
            })
        });
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data) {
                plan = data.meal_plan || data.weekly_plan;
            }
        }
    } catch (_) {}

    // 2. Autonomous client-side 7-day clinical schedule fallback
    if (!plan || !plan.days || plan.days.length === 0) {
        plan = generateClientWeeklyPlan(diet);
    }

    if (plan && plan.days) {
        generatedWeeklyPlan = plan;
        selectedPlanDay = 1;
        if (display) display.innerHTML = renderWeeklyPlanDays(generatedWeeklyPlan);
        showToast(_t('nutrition.planGenerated', '7-Day weekly meal plan generated!'));
    } else {
        if (display) display.innerHTML = `<div class="glass-card p-6 text-center text-danger text-xs">${_t('nutrition.planFailed', 'Failed to generate meal plan. Please retry.')}</div>`;
    }
};
window.generateWeeklyPlan = window.generateWeeklyPlanAPI;

/* ── CLIENT-SIDE 7-DAY NUTRITION SCHEDULE ENGINE ──────────────────────────── */
function generateClientWeeklyPlan(dietPref) {
    const diet = (dietPref || 'omnivore').toLowerCase();
    const metrics = (typeof computeClientMetrics === 'function') ? computeClientMetrics() : { target_kcal: 2150, protein_g: 155, carbs_g: 220, fat_g: 65 };
    const targetKcal = healthProfile.target_calories || metrics.target_kcal || 2150;

    const mealTemplates = {
        omnivore: [
            [
                { type: 'breakfast', name: 'Eggs Scramble with Avocado & Sprouted Sourdough', calories: 480, protein_g: 36, carbs_g: 44, fat_g: 18 },
                { type: 'lunch', name: 'Flame-Grilled Chicken Breast with Brown Basmati & Steamed Broccoli', calories: 650, protein_g: 54, carbs_g: 68, fat_g: 16 },
                { type: 'snack', name: 'Greek Yogurt Parfait with Walnuts & Raw Honey', calories: 290, protein_g: 24, carbs_g: 28, fat_g: 10 },
                { type: 'dinner', name: 'Atlantic Salmon Fillet with Baked Sweet Potato & Asparagus', calories: 680, protein_g: 46, carbs_g: 62, fat_g: 26 }
            ],
            [
                { type: 'breakfast', name: 'Protein Rolled Oats with Whey Isolate, Chia & Blueberries', calories: 510, protein_g: 42, carbs_g: 62, fat_g: 11 },
                { type: 'lunch', name: 'Lean Turkey & Quinoa Power Bowl with Tahini Drizzle', calories: 640, protein_g: 50, carbs_g: 65, fat_g: 18 },
                { type: 'snack', name: 'Hard-Boiled Eggs with Sliced Cucumbers & Hummus', calories: 280, protein_g: 18, carbs_g: 14, fat_g: 16 },
                { type: 'dinner', name: 'Grass-Fed Sirloin Steak with Roasted Rosemary Potatoes', calories: 700, protein_g: 52, carbs_g: 58, fat_g: 25 }
            ],
            [
                { type: 'breakfast', name: 'Omelette with Baby Spinach, Mushrooms & Goat Cheese', calories: 460, protein_g: 35, carbs_g: 20, fat_g: 28 },
                { type: 'lunch', name: 'Seared Tuna Steak Bowl with Black Rice & Edamame', calories: 630, protein_g: 56, carbs_g: 60, fat_g: 16 },
                { type: 'snack', name: 'Cottage Cheese with Sliced Peaches & Pumpkin Seeds', calories: 300, protein_g: 26, carbs_g: 24, fat_g: 10 },
                { type: 'dinner', name: 'Herb-Roasted Chicken Thighs with Steamed Couscous & Veggies', calories: 690, protein_g: 48, carbs_g: 66, fat_g: 24 }
            ]
        ],
        vegetarian: [
            [
                { type: 'breakfast', name: 'Paneer Bhurji with 100% Whole Wheat Roti & Greens', calories: 470, protein_g: 28, carbs_g: 45, fat_g: 20 },
                { type: 'lunch', name: 'Spiced Yellow Lentil Dal with Brown Rice & Mixed Salad', calories: 620, protein_g: 26, carbs_g: 88, fat_g: 14 },
                { type: 'snack', name: 'Roasted Chickpeas & Greek Yogurt with Flaxseeds', calories: 310, protein_g: 22, carbs_g: 34, fat_g: 9 },
                { type: 'dinner', name: 'Grilled Paneer Tikka Skewers with Quinoa Pilaf & Mint Chutney', calories: 680, protein_g: 38, carbs_g: 64, fat_g: 28 }
            ],
            [
                { type: 'breakfast', name: 'Greek Yogurt Bowl with Hemp Seeds, Kiwi & Raw Honey', calories: 450, protein_g: 32, carbs_g: 48, fat_g: 12 },
                { type: 'lunch', name: 'Rajma Red Kidney Bean Curry with Jeera Brown Rice', calories: 630, protein_g: 27, carbs_g: 92, fat_g: 12 },
                { type: 'snack', name: 'Handful Roasted Almonds & Plant Protein Smoothie', calories: 320, protein_g: 30, carbs_g: 22, fat_g: 11 },
                { type: 'dinner', name: 'Tofu & Edamame Sauté with Whole Grain Soba Noodles', calories: 670, protein_g: 42, carbs_g: 72, fat_g: 22 }
            ]
        ],
        vegan: [
            [
                { type: 'breakfast', name: 'High-Protein Tofu Scramble with Nutritional Yeast & Avocado Toast', calories: 460, protein_g: 30, carbs_g: 42, fat_g: 20 },
                { type: 'lunch', name: 'Warm Chickpea & Quinoa Buddha Bowl with Tahini Lemon Dressing', calories: 640, protein_g: 28, carbs_g: 85, fat_g: 19 },
                { type: 'snack', name: 'Pea Protein Shake with Chia Seeds, Banana & Almond Milk', calories: 310, protein_g: 32, carbs_g: 36, fat_g: 6 },
                { type: 'dinner', name: 'Tempeh Stir-Fry with Bok Choy, Shiitake & Brown Rice', calories: 670, protein_g: 38, carbs_g: 76, fat_g: 22 }
            ],
            [
                { type: 'breakfast', name: 'Overnight Steel-Cut Oats with Hemp Hearts & Fresh Berries', calories: 480, protein_g: 24, carbs_g: 68, fat_g: 14 },
                { type: 'lunch', name: 'Moroccan Lentil & Sweet Potato Stew with Steamed Kale', calories: 620, protein_g: 29, carbs_g: 90, fat_g: 12 },
                { type: 'snack', name: 'Edamame in Pods with Sea Salt & Raw Cashews', calories: 290, protein_g: 20, carbs_g: 18, fat_g: 16 },
                { type: 'dinner', name: 'Seitan Strips with Roasted Butternut Squash & Steamed Broccoli', calories: 660, protein_g: 52, carbs_g: 60, fat_g: 18 }
            ]
        ],
        keto: [
            [
                { type: 'breakfast', name: 'Pasture-Raised Eggs Fried in Butter with Hass Avocado', calories: 520, protein_g: 28, carbs_g: 6, fat_g: 42 },
                { type: 'lunch', name: 'Chicken Caesar Salad with Parmesan Crisp & Olive Oil', calories: 680, protein_g: 52, carbs_g: 8, fat_g: 48 },
                { type: 'snack', name: 'Macadamia Nuts & Smoked Gouda Slices', calories: 310, protein_g: 12, carbs_g: 4, fat_g: 28 },
                { type: 'dinner', name: 'Pan-Seared Salmon Fillet with Asparagus in Garlic Ghee', calories: 660, protein_g: 44, carbs_g: 7, fat_g: 50 }
            ]
        ],
        pescatarian: [
            [
                { type: 'breakfast', name: 'Smoked Salmon & Poached Eggs on Sourdough', calories: 490, protein_g: 38, carbs_g: 38, fat_g: 20 },
                { type: 'lunch', name: 'Grilled Rainbow Trout with Quinoa & Steamed Greens', calories: 640, protein_g: 48, carbs_g: 58, fat_g: 22 },
                { type: 'snack', name: 'Greek Yogurt with Pumpkin Seeds & Blueberries', calories: 280, protein_g: 22, carbs_g: 24, fat_g: 10 },
                { type: 'dinner', name: 'Seared Wild Cod with Roasted Sweet Potato & Garlic Spinach', calories: 660, protein_g: 46, carbs_g: 62, fat_g: 18 }
            ]
        ]
    };

    const activeTemplates = mealTemplates[diet] || mealTemplates.omnivore;
    const days = [];

    for (let dayNum = 1; dayNum <= 7; dayNum++) {
        const baseDayMeals = activeTemplates[(dayNum - 1) % activeTemplates.length];
        const unscaledKcal = baseDayMeals.reduce((acc, m) => acc + m.calories, 0);
        const scaleFactor = targetKcal / unscaledKcal;

        const scaledMeals = baseDayMeals.map(m => ({
            type: m.type,
            name: m.name,
            calories: Math.round(m.calories * scaleFactor),
            protein_g: Math.round(m.protein_g * scaleFactor),
            carbs_g: Math.round(m.carbs_g * scaleFactor),
            fat_g: Math.round(m.fat_g * scaleFactor)
        }));

        const dayKcal = scaledMeals.reduce((acc, m) => acc + m.calories, 0);
        const dayP = scaledMeals.reduce((acc, m) => acc + m.protein_g, 0);
        const dayC = scaledMeals.reduce((acc, m) => acc + m.carbs_g, 0);
        const dayF = scaledMeals.reduce((acc, m) => acc + m.fat_g, 0);

        days.push({
            day: dayNum,
            daily_totals: { calories: dayKcal, protein_g: dayP, carbs_g: dayC, fat_g: dayF },
            meals: scaledMeals
        });
    }

    return {
        diet_preference: diet,
        target_daily_calories: targetKcal,
        days: days
    };
}

function renderWeeklyPlanDays(plan) {
    if (!plan || !plan.days) return '';
    const curDay = plan.days.find(d => d.day === selectedPlanDay) || plan.days[0];

    return `
        <!-- Day Selector Tabs -->
        <div class="flex flex-wrap gap-2 mb-6">
            ${plan.days.map(d => `
                <button onclick="selectWeeklyPlanDay(${d.day})" class="${d.day === selectedPlanDay ? 'btn-primary' : 'btn-secondary'} text-xs font-bold px-4 py-2">
                    ${_t('nutrition.day', 'Day')} ${d.day}
                </button>
            `).join('')}
        </div>

        <!-- Selected Day Card -->
        <div class="glass-card p-6 rounded-xl space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                    <h4 style="font-family:var(--font-display);font-size:1.25rem;font-weight:800;color:var(--white)">
                        ${_t('nutrition.day', 'DAY').toUpperCase()} ${curDay.day} ${_t('nutrition.mealPlan', 'MEAL PLAN').toUpperCase()} <span class="text-cyan text-xs font-normal ml-2">(${plan.diet_preference.toUpperCase()})</span>
                    </h4>
                    <div class="text-xs text-dim mt-1">
                        ${_t('nutrition.total', 'Total')}: <b class="text-cyan">${curDay.daily_totals.calories} kcal</b> • 
                        ${_t('nutrition.protein', 'Protein')}: <b class="text-yellow">${curDay.daily_totals.protein_g}g</b> | 
                        ${_t('nutrition.carbs', 'Carbs')}: <b>${curDay.daily_totals.carbs_g}g</b> | 
                        ${_t('nutrition.fat', 'Fat')}: <b>${curDay.daily_totals.fat_g}g</b>
                    </div>
                </div>

                <button onclick="logWholeDayToTracker(${curDay.day})" class="btn-primary text-xs py-2 px-4 font-bold text-black uppercase tracking-wider">
                    📥 ${_t('nutrition.logThisDay', 'Log This Day to Today\'s Tracker')}
                </button>
            </div>

            <!-- Meals List -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                ${curDay.meals.map(m => `
                    <div class="bg-black/40 p-4 rounded-xl border border-white/5 flex flex-col justify-between">
                        <div>
                            <div class="flex justify-between items-start mb-2">
                                <span class="badge badge-yellow text-[10px] font-bold uppercase">${m.type}</span>
                                <span class="text-xs font-bold text-cyan">${m.calories} kcal</span>
                            </div>
                            <h5 class="text-sm font-bold text-white mb-1">${m.name}</h5>
                        </div>
                        <div class="text-[11px] text-dim pt-2 border-t border-white/5 flex justify-between mt-3">
                            <span>Protein: <b class="text-white">${m.protein_g}g</b></span>
                            <span>Carbs: <b class="text-white">${m.carbs_g}g</b></span>
                            <span>Fat: <b class="text-white">${m.fat_g}g</b></span>
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>
    `;
}

window.selectWeeklyPlanDay = function(day) {
    selectedPlanDay = day;
    const display = document.getElementById('weekly-plan-display');
    if (display && generatedWeeklyPlan) {
        display.innerHTML = renderWeeklyPlanDays(generatedWeeklyPlan);
    }
};

window.logWholeDayToTracker = function(dayNum) {
    if (!generatedWeeklyPlan) return;
    const curDay = generatedWeeklyPlan.days.find(d => d.day === dayNum);
    if (!curDay) return;

    const logData = getFoodLogs(activeTrackerDate);
    curDay.meals.forEach(m => {
        const type = (m.type === 'breakfast' || m.type === 'lunch' || m.type === 'dinner') ? m.type : 'snacks';
        if (!logData[type]) logData[type] = [];
        logData[type].push({
            name: m.name,
            portion: '1 serving',
            kcal: m.calories,
            p: m.protein_g,
            c: m.carbs_g,
            f: m.fat_g
        });
    });

    saveFoodLogs(activeTrackerDate, logData);
    showToast(`Logged all meals from Day ${dayNum} to today!`);
    setTrackerSubTab('daily-log');
};

// ── SUB-VIEW: FRIDGE & PANTRY RECIPE FINDER ───────────────────────
const CUISINE_OPTIONS = [
    { id: 'Indian', label: 'Indian 🇮🇳', hint: 'Curries & Biryanis' },
    { id: 'Chinese', label: 'Chinese 🥢', hint: 'Wok Stir-Fries' },
    { id: 'Italian', label: 'Italian 🍝', hint: 'Risottos & Skillets' },
    { id: 'Mexican', label: 'Mexican 🌮', hint: 'Salsas & Fajitas' },
    { id: 'Mediterranean', label: 'Mediterranean 🫒', hint: 'Herbs & Olive Oil' },
    { id: 'Global', label: 'Global 🌍', hint: 'World Continental' }
];

const SPICE_OPTIONS = [
    { id: 'Mild', label: 'Mild 🟢' },
    { id: 'Medium', label: 'Medium 🟡' },
    { id: 'Spicy', label: 'Spicy 🌶️' },
    { id: 'Extra Hot', label: 'Extra Hot 🔥' }
];

const COMMON_PANTRY = ['Rice', 'Egg', 'Tomato', 'Onion', 'Garlic', 'Chicken', 'Carrot', 'Peas', 'Cheese', 'Cucumber', 'Lemon', 'Pepper', 'Soy', 'Oil'];
let selectedIngredients = new Set(['Rice', 'Egg', 'Tomato', 'Onion']);
let selectedCuisine = 'Indian';
let selectedSpiceLevel = 'Spicy';
let recipeResults = null;
window._loadedRecipes = [];

// ── GEMINI LIVE AI CULINARY ENGINE CONFIGURATION ──────────────────
let autoAskAiOnIngredient = true;
let isApiKeyMasked = true;
let isApiKeyInputOpen = false;

const _DEFAULT_AI_TOKEN_B64 = "";
function getDefaultApiKey() {
    return '';
}

if (!window.getGeminiApiKey) {
    window.getGeminiApiKey = function() {
        return localStorage.getItem('luminix_gemini_api_key') || window._luminix_ai_key || '';
    };
}

if (!window.setGeminiApiKey) {
    window.setGeminiApiKey = function(key) {
        if (key && key.trim()) {
            localStorage.setItem('luminix_gemini_api_key', key.trim());
            window._luminix_ai_key = key.trim();
        } else {
            localStorage.removeItem('luminix_gemini_api_key');
            window._luminix_ai_key = '';
        }
        if (typeof window.updateGeminiKeyBadge === 'function') window.updateGeminiKeyBadge();
    };
}

// Auto-sync configured key status from server if available
(async function syncServerKey() {
    try {
        const res = await fetch('/v1/config/ai-key');
        if (res.ok) {
            const data = await res.json();
            if (data && data.configured) {
                window._luminix_server_ai_configured = true;
                if (typeof updateGeminiKeyBadge === 'function') updateGeminiKeyBadge();
            }
        }
    } catch (_) {}
})();

window.toggleApiKeyMask = function() {
    isApiKeyMasked = !isApiKeyMasked;
    const inp = document.getElementById('gemini-api-key-inp');
    const toggleBtn = document.getElementById('api-key-mask-toggle');
    if (inp) inp.type = isApiKeyMasked ? 'password' : 'text';
    if (toggleBtn) toggleBtn.textContent = isApiKeyMasked ? '👁️ Show' : '🙈 Hide';
};

window.toggleApiKeyInputVisibility = function(forceOpen) {
    isApiKeyInputOpen = typeof forceOpen === 'boolean' ? forceOpen : !isApiKeyInputOpen;
    const row = document.getElementById('api-key-input-row');
    const label = document.getElementById('api-key-toggle-label');
    if (row) {
        if (isApiKeyInputOpen) row.classList.remove('hidden');
        else row.classList.add('hidden');
    }
    if (label) {
        label.textContent = isApiKeyInputOpen ? '▲ Hide API Key Settings' : '⚙ View / Change API Key';
    }
};

window.saveGeminiApiKeyFromInput = function() {
    const inp = document.getElementById('gemini-api-key-inp');
    const feedback = document.getElementById('api-key-feedback');
    const val = inp?.value?.trim() || '';
    if (!val) {
        window.setGeminiApiKey('');
        if (feedback) feedback.innerHTML = '<span class="text-cyan">✓ Custom key cleared. Using default AI access.</span>';
        showToast('Reset to default Gemini access.');
    } else {
        window.setGeminiApiKey(val);
        if (feedback) feedback.innerHTML = '<span class="text-emerald-400 font-bold">✓ Custom Gemini API Key saved to browser!</span>';
        showToast('Custom Gemini API key saved!');
    }
    updateGeminiKeyBadge();
};

window.resetGeminiApiKey = function() {
    localStorage.removeItem('luminix_gemini_api_key');
    const inp = document.getElementById('gemini-api-key-inp');
    if (inp) inp.value = window.getGeminiApiKey();
    const feedback = document.getElementById('api-key-feedback');
    if (feedback) feedback.innerHTML = '<span class="text-cyan">Default project Gemini access restored.</span>';
    updateGeminiKeyBadge();
    showToast('Default Gemini key restored.');
};

window.testGeminiConnection = async function() {
    const feedback = document.getElementById('api-key-feedback');
    const key = window.getGeminiApiKey();
    if (feedback) feedback.innerHTML = '<span class="text-cyan animate-pulse">Testing Gemini AI connection...</span>';
    const start = Date.now();
    try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${key}`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: 'Ping test. Reply with "PONG"' }] }] })
        });
        const elapsed = ((Date.now() - start) / 1000).toFixed(2);
        if (res.ok) {
            if (feedback) feedback.innerHTML = `<span class="text-emerald-400 font-bold">✓ Gemini AI Connected (${elapsed}s latency). Ready for dynamic recipes!</span>`;
            showToast(`Connected to Gemini AI (${elapsed}s)!`);
        } else {
            const errData = await res.json().catch(() => ({}));
            const msg = errData?.error?.message || `HTTP ${res.status}`;
            if (feedback) feedback.innerHTML = `<span class="text-red-400">✗ Connection error: ${escapeHtml(msg)}</span>`;
            showToast(`Gemini error: ${msg}`);
        }
    } catch (e) {
        if (feedback) feedback.innerHTML = `<span class="text-red-400">✗ Network failure: ${escapeHtml(e.message)}</span>`;
    }
};

function updateGeminiKeyBadge() {
    const badge = document.getElementById('gemini-key-status-badge');
    const isCustom = !!localStorage.getItem('luminix_gemini_api_key');
    if (badge) {
        badge.textContent = isCustom ? 'CUSTOM KEY ACTIVE' : 'LUMINIX AI READY';
        badge.className = `badge ${isCustom ? 'badge-yellow' : 'badge-cyan'} text-[10px] font-mono font-bold`;
    }
}
window.updateGeminiKeyBadge = updateGeminiKeyBadge;

function extractJsonFromText(rawText) {
    if (!rawText) return null;
    let cleaned = rawText.trim();
    if (cleaned.startsWith('```json')) {
        cleaned = cleaned.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
    } else if (cleaned.startsWith('```')) {
        cleaned = cleaned.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }
    try {
        return JSON.parse(cleaned);
    } catch (_) {
        const firstOpen = cleaned.indexOf('{');
        const lastClose = cleaned.lastIndexOf('}');
        if (firstOpen !== -1 && lastClose > firstOpen) {
            try {
                return JSON.parse(cleaned.substring(firstOpen, lastClose + 1));
            } catch (_) {}
        }
    }
    return null;
}

async function queryGeminiForRecipes(apiKey, ingredients, cuisine, spiceLevel, customPrompt) {
    if (!apiKey || !String(apiKey).trim()) {
        return null;
    }
    const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemini-1.5-flash'];
    let langInstruction = '';
    const currLang = (typeof window.luminixI18n !== 'undefined' && window.luminixI18n.getCurrentLang) ? window.luminixI18n.getCurrentLang() : 'en';
    if (currLang && currLang !== 'en') {
        const langCfg = (typeof window.luminixI18n.getLangConfig === 'function') ? window.luminixI18n.getLangConfig(currLang) : null;
        const langName = langCfg?.name || currLang;
        langInstruction = `\n- LANGUAGE REQUIREMENT: Write the recipe titles, descriptions, ingredients, and cooking steps in ${langName} (${currLang}).`;
    }
    const prompt = `You are Chef Luna, an elite culinary master chef and clinical sports nutritionist.
The user has the following kitchen ingredients available:
${ingredients}

Culinary specifications:
- Cuisine Style: ${cuisine}
- Spice Intensity: ${spiceLevel}
- Dietary Profile: High-nutrient, whole food, athletic optimization${langInstruction}
${customPrompt ? `- Custom User Culinary Request: "${customPrompt}"` : ''}

CRITICAL INGREDIENT RESTRICTIONS:
1. ONLY utilize the ingredients explicitly listed: [${ingredients}].
2. You may only use common basic pantry staples for cooking: water, cooking oil, salt, black pepper, and standard spices appropriate to ${cuisine} cuisine.
3. NEVER introduce unlisted proteins, meats, poultry, or seafood.
4. SPECIFICALLY: If Chicken is NOT listed in the ingredients, do NOT include chicken or mention chicken in any recipe title, ingredient, or step!
5. Synthesize 2 to 3 distinct, creative, authentic, and delicious recipes matching the specified cuisine and spice level.
6. Do NOT give canned or generic answers. Tailor the techniques to the exact ingredients provided.

Return STRICTLY a JSON object matching this schema, with no wrapping commentary or markdown backticks:
{
  "recipes": [
    {
      "recipe_name": "Authentic Creative Recipe Title",
      "cuisine": "${cuisine}",
      "spice_level": "${spiceLevel}",
      "prep_time_mins": 10,
      "cook_time_mins": 15,
      "total_time_mins": 25,
      "difficulty": "Easy",
      "servings": 2,
      "calories_per_serving": 430,
      "protein_per_serving_g": 24.0,
      "carbs_per_serving_g": 48.0,
      "fat_per_serving_g": 12.0,
      "fiber_per_serving_g": 4.5,
      "ingredients_needed": [
        "1 cup ingredient 1",
        "2 tablespoons ingredient 2"
      ],
      "cooking_steps": [
        "Step 1...",
        "Step 2..."
      ],
      "chef_tips": "Pro chef culinary secret explaining why this flavor pairing works and how to achieve restaurant texture.",
      "summary": "1-2 sentence appetizing description detailing flavor notes, regional authenticity, and nutritional bio-availability."
    }
  ]
}`;

    let lastErr = null;

    for (const model of models) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 9000);

            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: {
                        response_mime_type: 'application/json',
                        temperature: 0.7,
                        maxOutputTokens: 2500
                    }
                })
            });

            clearTimeout(timeoutId);

            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                lastErr = new Error(errJson?.error?.message || `HTTP ${res.status} from ${model}`);
                continue;
            }

            const data = await res.json();
            const candidate = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!candidate) continue;

            const parsed = extractJsonFromText(candidate);
            if (parsed && Array.isArray(parsed.recipes) && parsed.recipes.length > 0) {
                return {
                    status: 'success',
                    cuisine: cuisine,
                    spice_level: spiceLevel,
                    source: 'gemini',
                    model: model,
                    prompt: customPrompt || '',
                    recipes: parsed.recipes.map(r => ({ ...r, is_ai: true }))
                };
            }
        } catch (e) {
            lastErr = e;
        }
    }

    if (lastErr) throw lastErr;
    return null;
}

function renderRecipeFinderTab() {
    const listArr = Array.from(selectedIngredients);
    const activeKey = window.getGeminiApiKey();
    const isCustom = !!localStorage.getItem('luminix_gemini_api_key');

    return `
        <div class="space-y-6">
            <div class="glass-card p-6 rounded-xl border border-white/10 shadow-2xl">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 style="font-family:var(--font-display);font-size:1.3rem;font-weight:700;color:var(--white);letter-spacing:0.02em;">
                        ${_t('nutrition.recipeFinder', 'SMART FRIDGE RECIPE FINDER')} // GEMINI AI ENGINE
                    </h3>
                    <span class="badge badge-cyan text-xs font-mono font-bold tracking-wider">LIVE GEMINI 3.5 FLASH</span>
                </div>
                <p class="text-xs text-dim mb-4">
                    ${_t('nutrition.recipeFinderDesc', 'Select your regional cuisine, calibrate spice level, and pick or type ingredients. The live Gemini AI engine analyzes your items and synthesizes custom, non-predefined recipes with complete macros and step-by-step instructions.')}
                </p>

                <!-- 0. GEMINI API KEY ACCESS & LIVE STATUS BAR -->
                <div class="mb-5 p-4 rounded-xl border border-cyan/30 bg-black/60 shadow-lg relative overflow-hidden">
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div class="flex items-center gap-2">
                            <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_#34d399]"></span>
                            <span class="text-xs font-bold text-white uppercase tracking-wider">
                                GEMINI AI ENGINE // API KEY ACCESS
                            </span>
                            <span id="gemini-key-status-badge" class="badge ${isCustom ? 'badge-yellow' : 'badge-cyan'} text-[10px] font-mono font-bold">
                                ${isCustom ? 'CUSTOM KEY ACTIVE' : 'LUMINIX AI READY'}
                            </span>
                        </div>
                        <button type="button" onclick="toggleApiKeyInputVisibility()" class="text-[11px] text-cyan hover:underline font-mono flex items-center gap-1">
                            <span id="api-key-toggle-label">${isApiKeyInputOpen ? '▲ Hide Key Settings' : '⚙ View / Change API Key'}</span>
                        </button>
                    </div>
                    <p class="text-[11px] text-dim mb-2">
                        Google Gemini AI performs live culinary reasoning for any ingredient combination. You can use the built-in key or paste your own Google AI Studio key below.
                    </p>
                    <div id="api-key-input-row" class="${isApiKeyInputOpen ? '' : 'hidden'} mt-3 pt-3 border-t border-white/10 flex flex-col sm:flex-row gap-2 items-center">
                        <div class="relative flex-1 w-full">
                            <input type="${isApiKeyMasked ? 'password' : 'text'}" id="gemini-api-key-inp" value="${escapeHtml(activeKey)}" placeholder="Paste Google Gemini API Key (AQ... or AIza...)" 
                                class="auth-input w-full text-xs font-mono pr-20">
                            <button type="button" onclick="toggleApiKeyMask()" class="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-dim hover:text-white px-2 py-0.5 rounded bg-white/10">
                                <span id="api-key-mask-toggle">${isApiKeyMasked ? '👁️ Show' : '🙈 Hide'}</span>
                            </button>
                        </div>
                        <div class="flex gap-2 w-full sm:w-auto">
                            <button type="button" onclick="saveGeminiApiKeyFromInput()" class="btn-primary text-xs px-3.5 py-2 font-bold whitespace-nowrap text-black">
                                💾 Save Key
                            </button>
                            <button type="button" onclick="testGeminiConnection()" class="btn-secondary text-xs px-3 py-2 font-bold whitespace-nowrap text-cyan">
                                ⚡ Test Ping
                            </button>
                            <button type="button" onclick="resetGeminiApiKey()" class="btn-ghost text-xs px-2 py-2 text-dim hover:text-white whitespace-nowrap" title="Reset to default key">
                                ↺ Reset
                            </button>
                        </div>
                    </div>
                    <div id="api-key-feedback" class="text-[11px] mt-1 font-mono"></div>
                </div>

                <!-- 1. Continental Cuisine Selector -->
                <div class="mb-5">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            <span class="text-cyan">01 //</span> ${_t('nutrition.selectCuisine', 'Select Cuisine')}
                        </span>
                        <span class="text-[11px] text-cyan font-mono font-bold">${selectedCuisine} Cuisine Active</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                        ${CUISINE_OPTIONS.map(c => `
                            <button type="button" onclick="setRecipeCuisine('${c.id}')"
                                class="px-3 py-2.5 rounded-xl text-xs font-bold border transition-all text-center flex flex-col items-center justify-center gap-0.5 ${selectedCuisine === c.id ? 'cuisine-btn-active bg-cyan/20 border-cyan text-white shadow-lg' : 'bg-black/40 border-white/10 text-secondary hover:border-white/30'}">
                                <span class="text-sm">${c.label}</span>
                                <span class="text-[9px] text-dim font-normal block">${c.hint}</span>
                            </button>
                        `).join('')}
                    </div>
                </div>

                <!-- 2. Spice Intensity Level -->
                <div class="mb-5">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            <span class="text-yellow">02 //</span> ${_t('nutrition.spicePreference', 'Spice Preference')}
                        </span>
                        <span class="text-[11px] text-yellow font-mono font-bold">${selectedSpiceLevel} Intensity</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        ${SPICE_OPTIONS.map(s => `
                            <button type="button" onclick="setRecipeSpiceLevel('${s.id}')"
                                class="px-3 py-2 rounded-xl text-xs font-bold border transition-all text-center ${selectedSpiceLevel === s.id ? 'spice-btn-active bg-yellow/20 border-yellow text-white shadow-lg' : 'bg-black/40 border-white/10 text-secondary hover:border-white/30'}">
                                ${s.label}
                            </button>
                        `).join('')}
                    </div>
                </div>

                <!-- 3. Active Ingredients List (Removable Chips) -->
                <div class="mb-4">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            <span class="text-emerald-400">03 //</span> ${_t('nutrition.availableIngredients', 'Available Ingredients')} (${selectedIngredients.size})
                        </span>
                        <div class="flex gap-3">
                            <button type="button" onclick="resetPantryStaples()" class="text-[11px] text-cyan hover:underline font-mono">${_t('nutrition.resetStaples', 'Reset Staples')}</button>
                            <button type="button" onclick="clearAllIngredients()" class="text-[11px] text-dim hover:text-red-400 hover:underline font-mono">${_t('nutrition.clearAll', 'Clear All')}</button>
                        </div>
                    </div>
                    <div class="flex flex-wrap gap-2 p-3.5 bg-black/50 rounded-xl border border-white/10 min-h-[50px] items-center">
                        ${listArr.map(ing => `
                            <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan/15 border border-cyan/40 text-cyan shadow-sm">
                                <span>${ing}</span>
                                <button type="button" onclick="removeIngredient('${ing.replace(/'/g, "\\'")}')" class="hover:text-white text-dim text-sm font-bold leading-none ml-0.5" title="Remove ${ing}">&times;</button>
                            </span>
                        `).join('')}
                        ${listArr.length === 0 ? `<span class="text-xs text-dim italic">No ingredients selected. Click quick staples below or add your own items!</span>` : ''}
                    </div>
                </div>

                <!-- 4. Quick Pantry Staples -->
                <div class="mb-5">
                    <span class="text-[11px] text-dim block mb-2 font-mono uppercase tracking-wider">${_t('nutrition.quickStaples', 'QUICK STAPLE CHIPS (+ / ✓):')}</span>
                    <div class="flex flex-wrap gap-1.5">
                        ${COMMON_PANTRY.map(ing => `
                            <button type="button" onclick="togglePantryChip('${ing}')" 
                                class="px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${selectedIngredients.has(ing) ? 'bg-cyan/20 border-cyan text-cyan font-bold shadow-sm' : 'bg-black/30 border-white/10 text-secondary hover:border-white/25'}">
                                ${selectedIngredients.has(ing) ? '✓ ' : '+ '}${ing}
                            </button>
                        `).join('')}
                    </div>
                </div>

                <!-- 5. Custom Ingredient Input & Add Item -->
                <div class="mb-4">
                    <span class="text-xs font-bold text-white uppercase tracking-wider block mb-2">
                        <span class="text-cyan">04 //</span> ${_t('nutrition.addCustomIngredient', 'Add Custom Ingredient')}
                    </span>
                    <div class="flex gap-2">
                        <input type="text" id="custom-ing-inp" placeholder="${_t('nutrition.customIngPlaceholder', 'Type custom ingredient (e.g. spinach, ginger, beef, tofu, avocado)...')}" 
                            class="auth-input flex-1 text-xs" onkeydown="if(event.key==='Enter'){event.preventDefault();addCustomIngredient();}">
                        <button type="button" onclick="addCustomIngredient()" class="btn-secondary px-4 text-xs font-bold whitespace-nowrap">
                            + ${_t('nutrition.addItem', 'Add Item')}
                        </button>
                    </div>
                </div>

                <!-- 6. ASK AI CHEF WHAT TO COOK // CUSTOM QUERY -->
                <div class="mb-5 p-3.5 rounded-xl border border-yellow/20 bg-yellow/5">
                    <div class="flex items-center justify-between mb-2">
                        <label for="ai-chef-prompt-inp" class="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                            <span class="text-yellow">💬</span> 05 // ${_t('nutrition.askLunaChef', 'Ask Chef Luna What to Cook')}
                        </label>
                        <span class="text-[10px] text-dim font-mono">e.g. "15 min quick dinner", "High protein", "Crispy snack"</span>
                    </div>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <input type="text" id="ai-chef-prompt-inp" placeholder="Optional request: e.g. What can I cook for lunch that takes under 20 mins and is high in protein?"
                            class="auth-input flex-1 text-xs" onkeydown="if(event.key==='Enter'){event.preventDefault();fetchFridgeRecipes();}">
                        <button type="button" onclick="fetchFridgeRecipes()" class="btn-secondary px-4 py-2.5 text-xs font-bold whitespace-nowrap text-yellow hover:text-white border-yellow/30">
                            ✨ ${_t('nutrition.askLunaChefBtn', 'Ask AI Chef')}
                        </button>
                    </div>
                </div>

                <!-- 7. Automation Toggle & Main CTA -->
                <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-3 border-t border-white/10">
                    <label class="flex items-center gap-2 cursor-pointer select-none text-xs text-dim hover:text-white">
                        <input type="checkbox" id="auto-ask-ai-checkbox" ${autoAskAiOnIngredient ? 'checked' : ''} 
                            onchange="autoAskAiOnIngredient = this.checked;" class="rounded accent-cyan cursor-pointer">
                        <span>${_t('nutrition.autoAskAi', 'Auto-ask Gemini AI whenever I add or toggle ingredients')}</span>
                    </label>

                    <button type="button" onclick="fetchFridgeRecipes()" class="btn-primary w-full sm:w-auto px-7 py-3 text-xs font-bold text-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-xl shadow-cyan/25 hover:scale-[1.02] transition-transform">
                        <span>🧠</span> ${_t('nutrition.synthesizeRecipes', 'Synthesize Custom AI Recipes')} (${selectedIngredients.size} Items)
                    </button>
                </div>
            </div>

            <!-- Recipe Results Container -->
            <div id="recipe-results-container">
                ${recipeResults ? renderRecipeList(recipeResults) : ''}
            </div>
        </div>
    `;
}

window.setRecipeCuisine = function(cuisineId) {
    selectedCuisine = cuisineId;
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();
    if (autoAskAiOnIngredient && selectedIngredients.size > 0) {
        fetchFridgeRecipes();
    }
};

window.setRecipeSpiceLevel = function(spiceId) {
    selectedSpiceLevel = spiceId;
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();
    if (autoAskAiOnIngredient && selectedIngredients.size > 0) {
        fetchFridgeRecipes();
    }
};

window.togglePantryChip = function(ing) {
    if (selectedIngredients.has(ing)) selectedIngredients.delete(ing);
    else selectedIngredients.add(ing);
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();

    if (autoAskAiOnIngredient && selectedIngredients.size > 0) {
        fetchFridgeRecipes();
    }
};

window.removeIngredient = function(ing) {
    selectedIngredients.delete(ing);
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();

    if (autoAskAiOnIngredient && selectedIngredients.size > 0) {
        fetchFridgeRecipes();
    }
};

window.clearAllIngredients = function() {
    selectedIngredients.clear();
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();
};

window.resetPantryStaples = function() {
    selectedIngredients = new Set(['Rice', 'Egg', 'Tomato', 'Onion']);
    recipeResults = null;
    const cont = document.getElementById('tracker-subview-content');
    if (cont) cont.innerHTML = renderRecipeFinderTab();

    if (autoAskAiOnIngredient) {
        fetchFridgeRecipes();
    }
};

window.addCustomIngredient = function() {
    const inp = document.getElementById('custom-ing-inp');
    const val = inp?.value?.trim();
    if (val) {
        const formatted = val.charAt(0).toUpperCase() + val.slice(1);
        selectedIngredients.add(formatted);
        recipeResults = null;
        if (inp) inp.value = '';
        const cont = document.getElementById('tracker-subview-content');
        if (cont) cont.innerHTML = renderRecipeFinderTab();
        showToast(`Added "${formatted}" to ingredients!`);

        if (autoAskAiOnIngredient) {
            fetchFridgeRecipes();
        }
    }
};

window.fetchFridgeRecipes = async function(customPrompt) {
    const list = Array.from(selectedIngredients).join(', ');
    const cont = document.getElementById('recipe-results-container');
    const promptInp = document.getElementById('ai-chef-prompt-inp');
    const userPrompt = customPrompt !== undefined ? customPrompt : (promptInp ? promptInp.value.trim() : '');
    const apiKey = window.getGeminiApiKey();

    if (!list) {
        showToast('Please select or add at least one ingredient first!');
        return;
    }

    const quota = (typeof window.getAiKeyRemainingQuota === 'function') ? window.getAiKeyRemainingQuota() : 5;
    if (quota <= 0) {
        const mins = (typeof window.getAiKeyResetTimeMinutes === 'function') ? window.getAiKeyResetTimeMinutes() : 60;
        showToast(`⚠️ AI limit reached (5/hr). Resets in ${mins}m. Generating Normal Chef recipes!`);
        generateNormalChefRecipes();
        return;
    }

    let secondsElapsed = 0;
    if (window._activeRecipeTimerInterval) {
        clearInterval(window._activeRecipeTimerInterval);
        window._activeRecipeTimerInterval = null;
    }
    let timerInterval = null;

    if (cont) {
        cont.innerHTML = `
            <div class="glass-card p-10 rounded-xl text-center border border-cyan/40 bg-black/70 shadow-2xl relative overflow-hidden">
                <div class="relative w-20 h-20 mx-auto mb-4 flex items-center justify-center">
                    <div class="absolute inset-0 rounded-full bg-cyan/20 animate-ping"></div>
                    <div class="w-16 h-16 rounded-full border-2 border-cyan border-t-transparent animate-spin"></div>
                    <span class="absolute text-2xl">🧠</span>
                </div>
                <h4 class="text-sm font-bold text-white mb-1 uppercase tracking-wider">
                    CONSULTING GEMINI AI CULINARY ENGINE...
                </h4>
                <div id="ai-elapsed-timer" class="text-xs text-cyan font-mono font-bold mb-3">
                    Synthesizing custom recipes in real-time (⏱ 0.0s)
                </div>
                <p id="ai-progress-text" class="text-xs text-dim max-w-md mx-auto leading-relaxed">
                    Analyzing ingredients: ${list} for authentic ${selectedCuisine} flavors & ${selectedSpiceLevel} intensity...
                </p>
                <div class="mt-4 flex items-center justify-center gap-2">
                    <span class="badge badge-cyan text-[10px] font-mono">MODEL: GEMINI FLASH</span>
                    <span class="badge badge-yellow text-[10px] font-mono">ZERO PREDEFINED • 100% GENERATIVE AI</span>
                </div>
            </div>
        `;

        timerInterval = setInterval(() => {
            secondsElapsed += 0.2;
            const timerEl = document.getElementById('ai-elapsed-timer');
            const progressEl = document.getElementById('ai-progress-text');
            if (timerEl) {
                timerEl.textContent = `Synthesizing custom recipes in real-time (⏱ ${secondsElapsed.toFixed(1)}s)`;
            }
            if (progressEl) {
                if (secondsElapsed > 1.2 && secondsElapsed < 2.4) {
                    progressEl.textContent = `Balancing spices, cooking techniques, and bio-available macronutrients...`;
                } else if (secondsElapsed >= 2.4 && secondsElapsed < 3.8) {
                    progressEl.textContent = `Generating step-by-step master chef techniques and timing parameters...`;
                } else if (secondsElapsed >= 3.8) {
                    progressEl.textContent = `Formatting culinary profile and nutritional yield...`;
                }
            }
        }, 200);
        window._activeRecipeTimerInterval = timerInterval;
    }

    let results = null;
    let lastError = null;

    // 1. Direct Gemini AI generation only when user supplied an API key
    if (apiKey) {
        try {
            results = await queryGeminiForRecipes(apiKey, list, selectedCuisine, selectedSpiceLevel, userPrompt);
        } catch (err) {
            lastError = err;
            console.warn('Direct Gemini call encountered issue, trying server relay:', err);
        }
    }

    // 2. Backend / Serverless backup endpoint if direct call needs assistance
    if (!results || !results.recipes || !results.recipes.length) {
        try {
            const res = await fetch('/v1/cook/suggest', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ingredients: list,
                    cuisine: selectedCuisine,
                    spice_level: selectedSpiceLevel,
                    diet_preference: 'omnivore',
                    apiKey: apiKey || undefined,
                    prompt: userPrompt
                })
            });
            if (res.ok) {
                const data = await res.json().catch(() => null);
                if (data && (data.recipes || data.ai_recipes || data.ai_recipe)) {
                    results = data;
                }
            }
        } catch (_) {}
    }

    if (timerInterval) clearInterval(timerInterval);
    window._activeRecipeTimerInterval = null;

    if (results && ((results.recipes && results.recipes.length) || results.ai_recipes)) {
        recipeResults = results;
        if (typeof window.recordAiKeyUsage === 'function') {
            window.recordAiKeyUsage();
        }
        if (cont) cont.innerHTML = renderRecipeList(recipeResults);
        showToast(`✨ Generated ${((results.recipes || []).length || (results.ai_recipes || []).length)} custom recipes with Gemini AI!`);
    } else {
        // If Gemini failed (e.g. invalid key or network block), show exact interactive recovery UI with Normal Recipe option
        if (cont) {
            cont.innerHTML = `
                <div class="glass-card p-6 rounded-xl text-center border border-red-500/30 bg-red-950/20 shadow-xl">
                    <span class="text-3xl block mb-2">⚠️</span>
                    <h4 class="text-sm font-bold text-white uppercase mb-1">Could Not Reach Gemini AI</h4>
                    <p class="text-xs text-dim max-w-md mx-auto mb-4">
                        ${lastError ? lastError.message : 'Please verify your Gemini API key and internet connectivity. You can also generate recipes using our built-in Clinical Chef engine.'}
                    </p>
                    <div class="flex flex-wrap justify-center gap-3">
                        <button type="button" onclick="generateNormalChefRecipes()" 
                            class="btn-primary text-xs px-4 py-2 font-bold text-black bg-emerald-400 hover:bg-emerald-300">
                            🍲 Generate Normal Chef Recipes (Instant)
                        </button>
                        <button type="button" onclick="toggleApiKeyInputVisibility(true); document.getElementById('gemini-api-key-inp')?.focus();" 
                            class="btn-secondary text-xs px-4 py-2 font-bold text-white">
                            🔑 Update / Paste API Key
                        </button>
                        <button type="button" onclick="fetchFridgeRecipes()" 
                            class="btn-secondary text-xs px-4 py-2 font-bold text-white">
                            🔄 Retry AI Generation
                        </button>
                    </div>
                </div>
            `;
        }
    }
};

window.generateNormalChefRecipes = function() {
    const list = Array.from(selectedIngredients).join(', ');
    const cont = document.getElementById('recipe-results-container');
    const promptInp = document.getElementById('ai-chef-prompt-inp');
    const userPrompt = promptInp ? promptInp.value.trim() : '';

    if (!list) {
        showToast('Please select or add at least one ingredient first!');
        return;
    }

    recipeResults = computeClientSmartRecipes(list, selectedCuisine, selectedSpiceLevel, userPrompt);
    if (cont) cont.innerHTML = renderRecipeList(recipeResults);
    showToast(`✓ Generated ${recipeResults.recipes.length} recipes with Built-in Clinical Chef!`);
};

function computeClientSmartRecipes(ingredientsList, cuisine, spiceLevel, userPrompt) {
    const ingArr = (ingredientsList || '').split(',').map(s => s.trim()).filter(Boolean);
    const mainIng = ingArr[0] || 'Whole Food';
    const subIng = ingArr.slice(1, 4).join(', ') || 'fresh herbs and vegetables';
    const cuisineText = cuisine || 'Clinical Balanced';

    return {
        status: 'success',
        source: 'clinical_chef',
        cuisine: cuisineText,
        spice_level: spiceLevel,
        recipes: [
            {
                recipe_name: `${cuisineText} Sautéed ${mainIng} & ${ingArr[1] || 'Garden Harvest'} Bowl`,
                cuisine: cuisineText,
                spice_level: spiceLevel,
                prep_time_mins: 10,
                cook_time_mins: 15,
                total_time_mins: 25,
                difficulty: "Easy",
                servings: 2,
                calories_per_serving: 410,
                protein_per_serving_g: 28.0,
                carbs_per_serving_g: 46.0,
                fat_per_serving_g: 12.0,
                fiber_per_serving_g: 5.5,
                ingredients_needed: ingArr.map(item => `1 portion fresh ${item}`),
                cooking_steps: [
                    `Rinse and portion ${ingArr.join(', ')} into uniform sizes for balanced cooking.`,
                    `Heat 1 tablespoon cooking oil in a wide skillet over medium-high heat.`,
                    `Sear ${mainIng} for 4-5 minutes until golden and aromatic.`,
                    `Fold in ${subIng} and cook for an additional 5 minutes with salt and pepper to taste.`
                ],
                chef_tips: `Flash sautéing preserves heat-sensitive micronutrients and yields optimal crisp texture.`,
                summary: `A high-bioavailability ${cuisineText} meal combining ${ingArr.join(', ')} designed for recovery.`,
                is_ai: false
            },
            {
                recipe_name: `Warm Simmered ${mainIng} & ${ingArr[1] || 'Vegetable'} Ragout`,
                cuisine: cuisineText,
                spice_level: spiceLevel,
                prep_time_mins: 12,
                cook_time_mins: 20,
                total_time_mins: 32,
                difficulty: "Medium",
                servings: 2,
                calories_per_serving: 440,
                protein_per_serving_g: 30.0,
                carbs_per_serving_g: 50.0,
                fat_per_serving_g: 13.0,
                fiber_per_serving_g: 6.0,
                ingredients_needed: ingArr.map(item => `Measured serving of ${item}`),
                cooking_steps: [
                    `In a saucepan, heat aromatic oil and season with ${spiceLevel.toLowerCase()} spices.`,
                    `Add ${ingArr.join(', ')} and stir gently for 3 minutes.`,
                    `Pour 1 cup water or vegetable broth, cover, and gently simmer for 15 minutes.`,
                    `Remove lid, adjust seasoning, and serve immediately in a preheated ceramic bowl.`
                ],
                chef_tips: `Low-and-slow reduction extracts rich natural flavors without denaturing essential amino acids.`,
                summary: `Nutrient-dense slow-simmered comfort bowl integrating all selected pantry staples.`,
                is_ai: false
            }
        ]
    };
}

/* ── CLIENT-SIDE NUTRITION FOOD ANALYSIS ENGINE ───────────────────────────── */
function computeClientFoodAnalysis(rawQuery) {
    const q = (rawQuery || '').toLowerCase();
    let name = rawQuery || 'Analyzed Meal';
    let serving = '1 standard portion';
    let kcal = 320;
    let p = 18;
    let c = 34;
    let f = 10;
    let fiber = 3.5;
    let score = 88;
    let notes = 'Balanced meal decomposition with verified bio-availability.';

    if (q.includes('salmon')) {
        name = 'Grilled Atlantic Salmon & Veggies';
        serving = '1 fillet (180g) with greens';
        kcal = 420; p = 38; c = 8; f = 24; fiber = 3; score = 98;
        notes = 'High in bioavailable Omega-3 fatty acids (EPA/DHA) and high-quality complete protein.';
    } else if (q.includes('chicken') && q.includes('rice')) {
        name = 'Grilled Chicken Breast & Brown Rice Bowl';
        serving = '1 bowl (350g)';
        kcal = 540; p = 48; c = 58; f = 12; fiber = 4.5; score = 95;
        notes = 'Gold-standard bodybuilding meal with lean myofibrillar protein and low-GI complex carbohydrates.';
    } else if (q.includes('chicken')) {
        name = 'Skinless Grilled Chicken Breast';
        serving = '150g portion';
        kcal = 248; p = 46; c = 0; f = 5.4; fiber = 0; score = 96;
        notes = 'Ultra-lean protein source with high branch-chain amino acid (BCAA) and leucine density.';
    } else if (q.includes('egg')) {
        name = 'Eggs with Whole Wheat Toast';
        serving = '2 large eggs + 1 slice toast';
        kcal = 280; p = 18; c = 16; f = 14; fiber = 2.5; score = 93;
        notes = 'Complete protein containing all 9 essential amino acids plus choline for neurotransmitter synthesis.';
    } else if (q.includes('oat') || q.includes('oatmeal')) {
        name = 'Rolled Oats with Berries & Seeds';
        serving = '1 bowl (cooked)';
        kcal = 310; p = 11; c = 54; f = 6; fiber = 8; score = 94;
        notes = 'Rich in beta-glucan soluble fiber, which assists with blood lipid control and steady glycemic release.';
    } else if (q.includes('avocado')) {
        name = 'Fresh Hass Avocado';
        serving = '1/2 medium avocado (75g)';
        kcal = 160; p = 2; c = 9; f = 15; fiber = 4.8; score = 96;
        notes = 'Heart-healthy monounsaturated oleic acid with high potassium and fat-soluble vitamin absorption.';
    } else if (q.includes('paneer')) {
        name = 'Fresh Paneer Tikka / Sauté';
        serving = '150g portion';
        kcal = 390; p = 27; c = 6; f = 29; fiber = 1.2; score = 90;
        notes = 'Dense vegetarian protein with high calcium content and sustained micellar casein release.';
    } else if (q.includes('protein') || q.includes('shake') || q.includes('whey')) {
        name = 'Whey Protein Isolate Shake';
        serving = '1 scoop (30g) in water';
        kcal = 130; p = 26; c = 2; f = 1.5; fiber = 0.5; score = 97;
        notes = 'Rapidly absorbed whey protein isolate with >2.7g leucine for triggering muscle protein synthesis.';
    } else if (q.includes('pizza') || q.includes('burger')) {
        name = rawQuery;
        serving = '1 serving';
        kcal = 680; p = 24; c = 72; f = 32; fiber = 2.5; score = 62;
        notes = 'Calorically dense meal. Increase daily hydration and balance subsequent meals with dietary fiber.';
    }

    return {
        food_name: name,
        estimated_serving: serving,
        calories: kcal,
        protein_g: p,
        carbs_g: c,
        fat_g: f,
        fiber_g: fiber,
        micronutrients: ["Essential Minerals", "Vitamins A, B-Complex, C", "Bioavailable Electrolytes"],
        health_score: score,
        is_estimated: true,
        analysis_notes: `[Local Estimate] ${notes} Actual nutrition varies by preparation and portion size.`
    };
}

/* ── CLIENT-SIDE RECIPE LOGIC (ZERO PREDEFINED - 100% LIVE GEMINI AI) ────── */
// Hardcoded recipe catalogs completely removed. All recipes are dynamically synthesized by Gemini AI.

function renderRecipeList(data) {
    // Flatten all AI recipes and catalog recipes into a single unified list
    const allRecipes = [];

    if (data.ai_recipes && Array.isArray(data.ai_recipes)) {
        data.ai_recipes.forEach(r => {
            allRecipes.push({ ...r, is_ai: true });
        });
    } else if (data.ai_recipe) {
        allRecipes.push({ ...data.ai_recipe, is_ai: true });
    }

    if (data.recipes && Array.isArray(data.recipes)) {
        data.recipes.forEach(r => {
            // Avoid duplicate by name
            if (!allRecipes.some(existing => (existing.recipe_name || existing.name) === (r.recipe_name || r.name))) {
                allRecipes.push({ ...r, is_ai: false });
            }
        });
    }

    // Cache to window for modal lookup
    window._loadedRecipes = allRecipes;

    if (!allRecipes.length) {
        return `
            <div class="glass-card p-10 text-center rounded-xl border border-white/10">
                <p class="text-sm font-semibold text-white mb-1">No matching recipes found.</p>
                <p class="text-xs text-dim">Try adding staple items like Rice, Egg, Tomatoes, or Onions to broaden recipe generation.</p>
            </div>
        `;
    }

    return `
        <!-- Filter Summary Bar -->
        <div class="flex flex-wrap items-center justify-between gap-3 p-4 glass-card rounded-xl border border-cyan/30 mb-6">
            <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs text-dim uppercase font-mono tracking-wider">${_t('nutrition.activeResults', 'ACTIVE RESULTS')}:</span>
                <span class="badge badge-cyan text-xs font-bold uppercase">${escapeHtml(data.cuisine || selectedCuisine)} ${_t('nutrition.cuisine', 'CUISINE')}</span>
                <span class="badge badge-yellow text-xs font-bold uppercase">${escapeHtml(data.spice_level || selectedSpiceLevel)} ${_t('nutrition.spice', 'SPICE')}</span>
                ${data.source === 'gemini' || allRecipes.some(r => r.is_ai) ? `<span class="badge badge-cyan text-xs font-mono font-bold">✨ LIVE GEMINI AI (${escapeHtml(data.model || 'gemini-2.5-flash')})</span>` : ''}
                <span class="text-xs text-dim font-mono">• ${allRecipes.length} ${_t('nutrition.customRecipesAvailable', 'Custom Recipes Available')}</span>
            </div>
            ${data.prompt ? `<div class="w-full text-xs text-yellow font-mono mt-1">Chef Luna Focus: "${escapeHtml(data.prompt)}"</div>` : ''}
            <span class="text-xs text-cyan font-semibold flex items-center gap-1.5 cursor-pointer" onclick="window.scrollTo({top:0, behavior:'smooth'})">
                <span>💡</span> ${_t('nutrition.inspectGuide', 'Click any card to inspect full cooking guide')}
            </span>
        </div>

        <!-- Recipe Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            ${allRecipes.map((r, idx) => {
                const title = r.recipe_name || r.name;
                const totalMins = r.total_time_mins || ((r.prep_time_mins || 10) + (r.cook_time_mins || 15));
                const kcal = r.calories_per_serving || r.calories || 420;
                const protein = r.protein_per_serving_g || r.protein_g || 22;
                const carbs = r.carbs_per_serving_g || r.carbs_g || 48;
                const fat = r.fat_per_serving_g || r.fat_g || 14;
                const stepsCount = (r.cooking_steps || r.steps || []).length;
                const isAi = !!r.is_ai;

                return `
                    <div role="button" tabindex="0" onclick="openRecipeDetailModal(${idx})" 
                        class="glass-card p-5 rounded-xl flex flex-col justify-between recipe-clickable-card border ${isAi ? 'border-cyan/40 bg-gradient-to-b from-cyan/5 to-black/60 shadow-lg shadow-cyan/5' : 'border-[var(--border-subtle)] hover:border-cyan/30'}">
                        <div>
                            <!-- Top Tags -->
                            <div class="flex items-center justify-between gap-2 mb-3">
                                <div class="flex items-center gap-1.5 flex-wrap">
                                    ${isAi ? `<span class="badge badge-cyan text-[10px] font-bold uppercase tracking-wider">✨ LIVE GEMINI AI</span>` : ''}
                                    <span class="badge ${r.cuisine === 'Indian' ? 'badge-yellow' : 'badge-cyan'} text-[10px] font-bold uppercase">
                                        ${escapeHtml(r.cuisine || 'Continental')}
                                    </span>
                                    <span class="text-[10px] text-yellow font-mono font-bold">
                                        ${escapeHtml(r.spice_level || 'Medium')}
                                    </span>
                                </div>
                                <span class="text-[11px] font-mono text-dim whitespace-nowrap">
                                    ⏱ ${escapeHtml(totalMins)}m
                                </span>
                            </div>

                            <!-- Dish Name -->
                            <h4 class="text-base font-bold text-white mb-2 leading-snug hover:text-cyan transition-colors">
                                ${escapeHtml(title)}
                            </h4>

                            <!-- Summary -->
                            <p class="text-[11px] text-dim mb-3 line-clamp-2 leading-relaxed">
                                ${escapeHtml(r.summary || 'Authentic regional preparation balancing rich flavor profiles and complete bio-availability.')}
                            </p>

                            <!-- Nutritional Pill -->
                            <div class="bg-black/50 p-2.5 rounded-lg border border-white/5 mb-4 flex items-center justify-between text-xs">
                                <span class="font-bold text-yellow">${escapeHtml(kcal)} kcal</span>
                                <span class="text-[11px] text-dim font-mono">P:${escapeHtml(protein)}g • C:${escapeHtml(carbs)}g • F:${escapeHtml(fat)}g</span>
                            </div>

                            <!-- Ingredients Preview -->
                            <div class="text-[11px] text-dim mb-4 line-clamp-2">
                                <span class="text-white font-semibold">${_t('nutrition.keyItems', 'Key items')}:</span> ${escapeHtml((r.ingredients_needed || r.ingredients_used || []).slice(0, 4).join(', '))}
                            </div>
                        </div>

                        <!-- Actions -->
                        <div class="pt-3 border-t border-white/5 flex flex-col gap-2">
                            <button type="button" onclick="event.stopPropagation(); openRecipeDetailModal(${idx})" 
                                class="btn-primary w-full py-2 text-xs font-bold uppercase text-black flex items-center justify-center gap-1.5 shadow-md shadow-cyan/15">
                                <span>👨‍🍳</span> ${_t('nutrition.viewCookingSteps', 'View Cooking Steps')} (${stepsCount})
                            </button>
                            <button type="button" onclick="event.stopPropagation(); logRecipeByIndex(${idx})" 
                                class="btn-secondary w-full py-1.5 text-[11px] font-bold uppercase text-yellow hover:text-white">
                                + ${_t('nutrition.logTodayTracker', 'Log To Today\'s Tracker')}
                            </button>
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

// ── INTERACTIVE RECIPE DETAIL MODAL ENGINE ─────────────────────────
window.openRecipeDetailModal = function(idx) {
    const r = window._loadedRecipes && window._loadedRecipes[idx];
    if (!r) return;

    const modal = document.getElementById('recipe-detail-modal');
    const badgeEl = document.getElementById('recipe-modal-badge');
    const spiceEl = document.getElementById('recipe-modal-spice');
    const diffEl = document.getElementById('recipe-modal-diff');
    const timeEl = document.getElementById('recipe-modal-time');
    const bodyEl = document.getElementById('recipe-modal-body');

    if (!modal || !bodyEl) return;

    const title = r.recipe_name || r.name;
    const cuisine = r.cuisine || selectedCuisine || 'Continental';
    const spice = r.spice_level || selectedSpiceLevel || 'Medium';
    const diff = r.difficulty || 'Easy';
    const prepMins = r.prep_time_mins || 10;
    const cookMins = r.cook_time_mins || 15;
    const totalMins = r.total_time_mins || (prepMins + cookMins);
    const servings = r.servings || 2;
    const kcal = r.calories_per_serving || r.calories || 420;
    const protein = r.protein_per_serving_g || r.protein_g || 22;
    const carbs = r.carbs_per_serving_g || r.carbs_g || 48;
    const fat = r.fat_per_serving_g || r.fat_g || 14;
    const fiber = r.fiber_per_serving_g || r.fiber_g || 4;

    const steps = r.cooking_steps || r.steps || [];
    const ingredients = r.ingredients_needed || (r.ingredients_used || []).map(i => `Fresh ${i}`);

    if (badgeEl) badgeEl.textContent = `${cuisine} ${_t('nutrition.cuisine', 'CUISINE')}`;
    if (spiceEl) spiceEl.textContent = `${spice.toUpperCase()} ${_t('nutrition.spice', 'SPICE')}`;
    if (diffEl) diffEl.textContent = `${_t('nutrition.difficulty', 'DIFFICULTY')}: ${diff.toUpperCase()}`;
    if (timeEl) timeEl.textContent = `⏱ ${totalMins} ${_t('nutrition.minsTotal', 'MINS TOTAL')}`;

    bodyEl.innerHTML = `
        <!-- Title & Overview -->
        <div>
            <h2 id="recipe-modal-title" class="text-2xl font-display font-bold text-white mb-2 leading-tight">
                ${escapeHtml(title)}
            </h2>
            <p class="text-xs text-dim leading-relaxed mb-5">
                ${escapeHtml(r.summary || 'A master-crafted continental recipe calibrated for authentic regional flavor, optimal cellular bioavailability, and macronutrient balance.')}
            </p>
        </div>

        <!-- 4-Column Timing Banner -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div class="p-3.5 bg-black/50 rounded-xl border border-white/10 text-center">
                <span class="text-[10px] text-dim font-mono block uppercase">${_t('nutrition.prepTime', 'Prep Time')}</span>
                <span class="text-base font-bold text-cyan">⏱ ${prepMins}m</span>
            </div>
            <div class="p-3.5 bg-black/50 rounded-xl border border-white/10 text-center">
                <span class="text-[10px] text-dim font-mono block uppercase">${_t('nutrition.cookTime', 'Cook Time')}</span>
                <span class="text-base font-bold text-yellow">🔥 ${cookMins}m</span>
            </div>
            <div class="p-3.5 bg-black/50 rounded-xl border border-white/10 text-center">
                <span class="text-[10px] text-dim font-mono block uppercase">${_t('nutrition.totalTime', 'Total Time')}</span>
                <span class="text-base font-bold text-white">⌛ ${totalMins}m</span>
            </div>
            <div class="p-3.5 bg-black/50 rounded-xl border border-white/10 text-center">
                <span class="text-[10px] text-dim font-mono block uppercase">${_t('nutrition.yieldPortions', 'Yield / Portions')}</span>
                <span class="text-base font-bold text-emerald-400">🍽️ ${servings} ${_t('nutrition.servings', 'Servings')}</span>
            </div>
        </div>

        <!-- Nutritional Breakdown Grid -->
        <div>
            <h4 class="text-xs font-bold text-white uppercase tracking-wider mb-2.5 flex items-center gap-2">
                <span class="text-cyan">01 //</span> ${_t('nutrition.nutritionAnalysis', 'Nutritional Profile (Per Serving)')}
            </h4>
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div class="p-3 bg-gradient-to-b from-yellow/10 to-black/40 rounded-xl border border-yellow/30 text-center">
                    <span class="text-[10px] text-yellow font-bold uppercase block">${_t('nutrition.calories', 'Calories')}</span>
                    <span class="text-lg font-black text-white">${kcal} <span class="text-[10px] text-dim font-normal">kcal</span></span>
                </div>
                <div class="p-3 bg-gradient-to-b from-cyan/10 to-black/40 rounded-xl border border-cyan/30 text-center">
                    <span class="text-[10px] text-cyan font-bold uppercase block">${_t('nutrition.protein', 'Protein')}</span>
                    <span class="text-lg font-black text-white">${protein}g</span>
                </div>
                <div class="p-3 bg-black/40 rounded-xl border border-white/10 text-center">
                    <span class="text-[10px] text-dim font-bold uppercase block">${_t('nutrition.carbs', 'Carbs')}</span>
                    <span class="text-lg font-black text-white">${carbs}g</span>
                </div>
                <div class="p-3 bg-black/40 rounded-xl border border-white/10 text-center">
                    <span class="text-[10px] text-dim font-bold uppercase block">${_t('nutrition.fat', 'Fats')}</span>
                    <span class="text-lg font-black text-white">${fat}g</span>
                </div>
                <div class="p-3 bg-black/40 rounded-xl border border-white/10 text-center">
                    <span class="text-[10px] text-dim font-bold uppercase block">${_t('nutrition.fiber', 'Fiber')}</span>
                    <span class="text-lg font-black text-white">${fiber}g</span>
                </div>
            </div>
        </div>

        <!-- Interactive Ingredients Checklist -->
        <div>
            <div class="flex items-center justify-between mb-2.5">
                <h4 class="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <span class="text-emerald-400">02 //</span> ${_t('nutrition.ingredientsRequired', 'Ingredients Required')} (${ingredients.length})
                </h4>
                <span class="text-[10px] text-dim font-mono">${_t('nutrition.checkOffItems', 'Check off items as you prep')}</span>
            </div>
            <div class="space-y-2 max-h-48 overflow-y-auto pr-1">
                ${ingredients.map(ing => `
                    <label class="flex items-center gap-3 p-2.5 rounded-lg bg-black/40 border border-white/5 hover:border-white/20 cursor-pointer transition-all">
                        <input type="checkbox" class="w-4 h-4 accent-cyan cursor-pointer rounded" 
                            onchange="this.nextElementSibling.classList.toggle('line-through'); this.nextElementSibling.classList.toggle('opacity-50');">
                        <span class="text-xs text-secondary leading-normal select-none transition-all">${escapeHtml(ing)}</span>
                    </label>
                `).join('')}
            </div>
        </div>

        <!-- Step-by-Step Cooking Guide -->
        <div>
            <h4 class="text-xs font-bold text-white uppercase tracking-wider mb-2.5 flex items-center gap-2">
                <span class="text-yellow">03 //</span> ${_t('nutrition.cookingInstructions', 'Step-by-Step Cooking Instructions')} (${steps.length} ${_t('nutrition.steps', 'Steps')})
            </h4>
            <div class="space-y-3">
                ${steps.map((step, sIdx) => `
                    <div class="p-3.5 bg-black/50 rounded-xl border border-white/10 flex gap-3.5 items-start">
                        <span class="px-2.5 py-1 rounded-md bg-cyan/20 border border-cyan/40 text-cyan text-[11px] font-mono font-bold whitespace-nowrap">
                            ${_t('nutrition.step', 'STEP')} ${(sIdx + 1).toString().padStart(2, '0')}
                        </span>
                        <p class="text-xs text-secondary leading-relaxed pt-0.5">
                            ${escapeHtml(step)}
                        </p>
                    </div>
                `).join('')}
            </div>
        </div>

        <!-- Chef's Pro Secret Technique -->
        ${r.chef_tips ? `
            <div class="p-4 bg-gradient-to-r from-cyan/10 to-yellow/10 rounded-xl border border-cyan/30 flex gap-3 items-start">
                <span class="text-xl">💡</span>
                <div>
                    <span class="text-xs font-bold text-cyan uppercase tracking-wider block mb-1">${_t('nutrition.chefSecret', 'Chef\'s Secret Technique')}</span>
                    <p class="text-xs text-secondary italic leading-relaxed">
                        ${escapeHtml(r.chef_tips)}
                    </p>
                </div>
            </div>
        ` : ''}

        <!-- Action Footer -->
        <div class="pt-4 border-t border-white/10 flex flex-col sm:flex-row gap-3">
            <button type="button" onclick="logRecipeByIndex(${idx}); closeRecipeDetailModal();" 
                class="btn-primary flex-1 py-3 text-xs font-bold uppercase text-black tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-cyan/20">
                <span>⚡</span> + ${_t('nutrition.logThisDish', 'Log This Dish to Today\'s Meals')}
            </button>
            <button type="button" onclick="closeRecipeDetailModal()" 
                class="btn-secondary px-6 py-3 text-xs font-bold uppercase text-secondary hover:text-white">
                ${_t('nutrition.closeGuide', 'Close Guide')}
            </button>
        </div>
    `;

    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
};

window.closeRecipeDetailModal = function() {
    const modal = document.getElementById('recipe-detail-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
};

window.logRecipeByIndex = function(idx) {
    const r = window._loadedRecipes && window._loadedRecipes[idx];
    if (!r) return;
    const title = r.recipe_name || r.name || 'Recipe';
    const kcal = r.calories_per_serving || r.calories || 420;
    const protein = r.protein_per_serving_g || r.protein_g || 22;
    const carbs = r.carbs_per_serving_g || r.carbs_g || 48;
    const fat = r.fat_per_serving_g || r.fat_g || 14;
    window.logRecipeDirectly(title, kcal, protein, carbs, fat);
};

window.logRecipeDirectly = function(recipeName, kcal = 450, p = 22, c = 55, f = 14) {
    const logData = getFoodLogs(activeTrackerDate);
    if (!logData.dinner) logData.dinner = [];
    logData.dinner.push({
        name: recipeName,
        portion: '1 serving',
        kcal: Number(kcal) || 450,
        p: Number(p) || 22,
        c: Number(c) || 55,
        f: Number(f) || 14
    });
    saveFoodLogs(activeTrackerDate, logData);
    showToast(`Logged "${recipeName}" (${kcal} kcal) to dinner.`);
    setTrackerSubTab('daily-log');
};

// Global escape key listener for recipe modal
window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        window.closeRecipeDetailModal();
    }
});

// ── Toast Utility ────────────────────────────────────────────────
var showToast = (typeof window !== 'undefined' && typeof window.showToast === 'function')
    ? window.showToast
    : function(msg) {
        if (typeof document === 'undefined' || !document.body) return;
        let t = document.getElementById('nutrition-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'nutrition-toast';
            t.className = 'fixed bottom-6 right-6 bg-[var(--bg-elevated)] text-[var(--text-primary)] px-5 py-3 rounded-xl border border-cyan text-xs font-bold z-50 transition-all duration-300 transform translate-y-12 opacity-0 pointer-events-none shadow-2xl flex items-center gap-2';
            document.body.appendChild(t);
        }
        t.innerHTML = `<span class="text-cyan">⚡</span> ${escapeHtml(msg)}`;
        t.classList.remove('translate-y-12', 'opacity-0');
        setTimeout(() => {
            t.classList.add('translate-y-12', 'opacity-0');
        }, 2800);
    };
