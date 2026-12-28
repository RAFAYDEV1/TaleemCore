import React from 'react';

export type FeeCategory = { id: string; name: string; code: string; isRecurring: boolean; isActive: boolean };
export type Discount = { id: string; name: string; discountScope: string; calcType: 'fixed' | 'percentage'; value: number; isActive: boolean };

// Prebuilt choices; the admin ticks the ones they use and adds their own.
export const FEE_CATEGORY_PRESETS: FeeCategory[] = [
  { id: 'cat-tuition', name: 'Monthly Tuition Fee', code: 'TUI', isRecurring: true, isActive: true },
  { id: 'cat-lab', name: 'Computer & Science Lab', code: 'LAB', isRecurring: true, isActive: true },
  { id: 'cat-transport', name: 'School Bus Transport', code: 'TRN', isRecurring: true, isActive: true },
  { id: 'cat-exam', name: 'Examination Fund', code: 'EXM', isRecurring: false, isActive: true },
  { id: 'cat-adm', name: 'Admission Fee', code: 'ADM', isRecurring: false, isActive: true },
  { id: 'cat-annual', name: 'Annual Charges', code: 'ANN', isRecurring: false, isActive: true },
  { id: 'cat-library', name: 'Library Fee', code: 'LIB', isRecurring: false, isActive: true },
  { id: 'cat-sports', name: 'Sports Fund', code: 'SPT', isRecurring: false, isActive: true },
];
export const DISCOUNT_PRESETS: Discount[] = [
  { id: 'disc-sibling', name: 'Sibling Concession (15%)', discountScope: 'sibling', calcType: 'percentage', value: 15, isActive: true },
  { id: 'disc-merit', name: 'Merit Scholarship (25%)', discountScope: 'merit', calcType: 'percentage', value: 25, isActive: true },
  { id: 'disc-staff', name: 'Staff Ward (50%)', discountScope: 'staff_ward', calcType: 'percentage', value: 50, isActive: true },
  { id: 'disc-orphan', name: 'Needy Student (PKR 1000)', discountScope: 'scholarship', calcType: 'fixed', value: 1000, isActive: true },
];

const input = 'border border-slate-200 rounded px-2 py-1.5';

/** Tick prebuilt items, edit them, add your own, remove any. Controlled: the parent decides when to save. */
export const FeeCatalogEditor: React.FC<{
  categories: FeeCategory[];
  discounts: Discount[];
  onChange: (next: { categories: FeeCategory[]; discounts: Discount[] }) => void;
}> = ({ categories, discounts, onChange }) => {
  const setCats = (c: FeeCategory[]) => onChange({ categories: c, discounts });
  const setDiscs = (d: Discount[]) => onChange({ categories, discounts: d });
  const addable = FEE_CATEGORY_PRESETS.filter((p) => !categories.some((c) => c.id === p.id));
  const addableDiscs = DISCOUNT_PRESETS.filter((p) => !discounts.some((d) => d.id === p.id));

  return (
    <div className="space-y-5 text-xs">
      <section className="space-y-2">
        <h4 className="font-semibold text-slate-900">Fee categories</h4>
        {categories.map((c, i) => (
          <div key={c.id} className="flex flex-wrap items-center gap-2">
            <input aria-label="Category name" value={c.name} onChange={(e) => setCats(categories.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={`${input} flex-1 min-w-40`} />
            <label className="flex items-center gap-1"><input type="checkbox" checked={c.isRecurring} onChange={(e) => setCats(categories.map((x, j) => (j === i ? { ...x, isRecurring: e.target.checked } : x)))} /> Monthly</label>
            <button type="button" onClick={() => setCats(categories.filter((_, j) => j !== i))} className="text-rose-700 font-medium cursor-pointer">Remove</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {addable.map((p) => <button key={p.id} type="button" onClick={() => setCats([...categories, p])} className="px-2 py-1 border border-slate-200 rounded cursor-pointer">+ {p.name}</button>)}
          <button type="button" onClick={() => setCats([...categories, { id: `cat-${Date.now().toString(36)}`, name: '', code: '', isRecurring: false, isActive: true }])} className="px-2 py-1 bg-indigo-800 text-white rounded cursor-pointer">+ Custom</button>
        </div>
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold text-slate-900">Discounts &amp; concessions</h4>
        {discounts.map((d, i) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2">
            <input aria-label="Discount name" value={d.name} onChange={(e) => setDiscs(discounts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={`${input} flex-1 min-w-40`} />
            <input aria-label="Value" type="number" min="0" value={d.value} onChange={(e) => setDiscs(discounts.map((x, j) => (j === i ? { ...x, value: Number(e.target.value) } : x)))} className={`${input} w-20 font-mono`} />
            <select aria-label="Type" value={d.calcType} onChange={(e) => setDiscs(discounts.map((x, j) => (j === i ? { ...x, calcType: e.target.value as Discount['calcType'] } : x)))} className={input}>
              <option value="percentage">%</option>
              <option value="fixed">PKR</option>
            </select>
            <button type="button" onClick={() => setDiscs(discounts.filter((_, j) => j !== i))} className="text-rose-700 font-medium cursor-pointer">Remove</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {addableDiscs.map((p) => <button key={p.id} type="button" onClick={() => setDiscs([...discounts, p])} className="px-2 py-1 border border-slate-200 rounded cursor-pointer">+ {p.name}</button>)}
          <button type="button" onClick={() => setDiscs([...discounts, { id: `disc-${Date.now().toString(36)}`, name: '', discountScope: 'custom', calcType: 'percentage', value: 10, isActive: true }])} className="px-2 py-1 bg-indigo-800 text-white rounded cursor-pointer">+ Custom</button>
        </div>
      </section>
    </div>
  );
};
