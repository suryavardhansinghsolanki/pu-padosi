export const PROHIBITED_ITEM_RULES = [
  {
    category: 'Money & Currency',
    examples: 'Cash, loans, UPI transfers, currency',
    pattern: /\b(cash|money|rupees|inr|currency)\b/i,
  },
  {
    category: 'Medicines & Drugs',
    examples: 'Tablets, capsules, prescriptions, painkillers',
    pattern: /\b(medicine|medicines|tablet|tablets|capsule|capsules|prescription|antibiotic|painkiller)\b/i,
  },
  {
    category: 'Weapons & Blades',
    examples: 'Knives, firearms, ammunition, dangerous blades',
    pattern: /\b(weapon|weapons|knife|knives|gun|firearm|ammunition)\b/i,
  },
  {
    category: 'Vehicles',
    examples: 'Bikes, scooters, scooties, cars',
    pattern: /\b(vehicle|vehicles|scooter|scooty|motorcycle|motorbike|car)\b/i,
  },
  {
    category: 'Gas Cylinders & Fuels',
    examples: 'LPG cylinders, propane, flammable canisters',
    pattern: /\b(gas cylinder|lpg|propane)\b/i,
  },
  {
    category: 'ID Documents',
    examples: 'Aadhaar, PAN card, Passport, Driving License, College ID',
    pattern: /\b(aadhaar|aadhar|pan card|passport|driving license|voter id|identity card|id card)\b/i,
  },
] as const;

export interface ProhibitedMatchResult {
  matched: boolean;
  category?: string;
  keyword?: string;
}

/**
 * Checks title and description against prohibited item categories before DB submission.
 * Postgres also enforces this rule via trigger as a second line of defense.
 */
export function findProhibitedItemMatch(
  title: string,
  description: string,
): ProhibitedMatchResult {
  const combined = `${title} ${description}`.trim();
  if (!combined) return { matched: false };

  for (const rule of PROHIBITED_ITEM_RULES) {
    const match = combined.match(rule.pattern);
    if (match) {
      return {
        matched: true,
        category: rule.category,
        keyword: match[0],
      };
    }
  }

  return { matched: false };
}
