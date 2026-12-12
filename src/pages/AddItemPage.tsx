import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  CalendarClock,
  Camera,
  CheckCircle2,
  IndianRupee,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import {
  compressListingPhoto,
  formatFileSizeKb,
  MAX_LISTING_PHOTOS,
} from '../lib/imageCompression';
import {
  createListing,
  createListingSchema,
  DURATION_PRESETS,
  normalizeAccessories,
} from '../lib/listings';
import { findProhibitedItemMatch, PROHIBITED_ITEM_RULES } from '../lib/prohibitedItems';
import { toDateTimeLocalValue } from '../lib/requests';
import {
  LISTING_CATEGORIES,
  LISTING_CONDITIONS,
  type ListingCategory,
  type ListingCondition,
  type ListingMode,
} from '../types/database';

interface SelectedPhoto {
  file: File;
  previewUrl: string;
  originalSize: number;
}

type PrimaryShareOption = 'give_free' | 'lend' | 'sell';
type LendPricingOption = 'free' | 'paid';

export function AddItemPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ListingCategory>('Books & Notes');
  const [condition, setCondition] = useState<ListingCondition>('Good');

  // Dynamic sharing / pricing mode
  const [shareOption, setShareOption] = useState<PrimaryShareOption>('lend');
  const [lendPricing, setLendPricing] = useState<LendPricingOption>('free');
  const [priceText, setPriceText] = useState('');
  const [estimatedValueText, setEstimatedValueText] = useState('');

  // Dynamic duration (preset, custom_date, or lifetime)
  const [durationType, setDurationType] = useState<'preset' | 'custom_date'>('preset');
  const [maxDurationHours, setMaxDurationHours] = useState<number>(72);
  const [availableUntil, setAvailableUntil] = useState<string>(() =>
    toDateTimeLocalValue(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
  );

  const [description, setDescription] = useState('');
  const [accessories, setAccessories] = useState<string[]>([]);
  const [accessoryDraft, setAccessoryDraft] = useState('');
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);

  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, [photos]);

  const prohibitedMatch = useMemo(
    () => findProhibitedItemMatch(title, description),
    [title, description],
  );

  const resolvedListingMode: ListingMode =
    shareOption === 'give_free'
      ? 'give_free'
      : shareOption === 'sell'
        ? 'sell'
        : lendPricing === 'paid'
          ? 'lend_paid'
          : 'lend_free';

  const isLifetimeMode = shareOption === 'give_free' || shareOption === 'sell';
  const showPriceInput =
    shareOption === 'sell' || (shareOption === 'lend' && lendPricing === 'paid');

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = MAX_LISTING_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setError(`You can upload up to ${MAX_LISTING_PHOTOS} photos per item.`);
      return;
    }

    setCompressing(true);
    try {
      const additions: SelectedPhoto[] = [];
      for (const rawFile of files.slice(0, remainingSlots)) {
        const compressed = await compressListingPhoto(rawFile);
        additions.push({
          file: compressed,
          previewUrl: URL.createObjectURL(compressed),
          originalSize: rawFile.size,
        });
      }
      setPhotos((prev) => [...prev, ...additions]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setCompressing(false);
    }
  }

  function removePhoto(index: number) {
    setPhotos((prev) => {
      const target = prev[index];
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  }

  function handleSelectShareOption(next: PrimaryShareOption) {
    setShareOption(next);
    setAutoSwitchNotice(null);
  }

  function handleSelectLendPricing(next: LendPricingOption) {
    setLendPricing(next);
    setAutoSwitchNotice(null);
  }

  function handlePriceChange(nextValue: string) {
    const trimmed = nextValue.trim();
    if (trimmed !== '' && Number(trimmed) === 0) {
      if (shareOption === 'sell') {
        setShareOption('give_free');
        setPriceText('');
        setAutoSwitchNotice(
          'Selling price ₹0 is not valid — automatically switched to Give Free (Lifetime).',
        );
        return;
      }
      if (shareOption === 'lend' && lendPricing === 'paid') {
        setLendPricing('free');
        setPriceText('');
        setAutoSwitchNotice(
          'Rental price ₹0 is not valid — automatically switched to Free Lend.',
        );
        return;
      }
    }
    setAutoSwitchNotice(null);
    setPriceText(nextValue);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!user) {
      setError('You must be signed in to post a resource.');
      return;
    }

    const parsedPrice =
      showPriceInput && priceText.trim().length > 0 ? Number(priceText.trim()) : null;
    const parsedEstimatedValue =
      estimatedValueText.trim().length > 0 ? Number(estimatedValueText.trim()) : null;

    const pendingAcc = accessoryDraft.trim();
    const combinedAccessories = pendingAcc
      ? normalizeAccessories([...accessories, pendingAcc])
      : accessories;

    const parsed = createListingSchema.safeParse({
      title,
      category,
      condition,
      listingMode: resolvedListingMode,
      priceInr: showPriceInput ? (Number.isNaN(parsedPrice) ? null : parsedPrice) : null,
      estimatedValueInr:
        parsedEstimatedValue !== null && !Number.isNaN(parsedEstimatedValue)
          ? parsedEstimatedValue
          : null,
      durationType: isLifetimeMode ? 'lifetime' : durationType,
      maxDurationHours: isLifetimeMode ? null : maxDurationHours,
      availableUntil: !isLifetimeMode && durationType === 'custom_date' ? availableUntil : null,
      description,
      accessories: combinedAccessories,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the listing details.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createListing(
        user.id,
        parsed.data,
        photos.map((p) => p.file),
      );
      navigate(`/item/${created.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create listing.');
      setSubmitting(false);
    }
  }

  return (
    <AppShell title="Add Resource">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 text-xs font-bold shadow-card">
          <span className="rounded-xl bg-pu-navy py-2 text-center text-white shadow-sm">
            Share / List Item
          </span>
          <Link
            to="/requests/new"
            className="rounded-xl py-2 text-center text-slate-600 transition hover:bg-slate-100 hover:text-pu-navy"
          >
            Post Borrow Request
          </Link>
        </div>

        {/* Prohibited Items Policy Banner */}
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Campus Safety Rule — Prohibited Items</p>
              <p className="mt-0.5 text-amber-900">
                Do not list:{' '}
                {PROHIBITED_ITEM_RULES.map((r) => r.category).join(', ')}. Violations are blocked
                automatically and reviewed by campus admins.
              </p>
            </div>
          </div>
        </section>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-6"
          noValidate
        >
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">Add Resource</h1>
            <p className="text-xs text-slate-500">
              Give free, lend (free or paid), or sell within Poornima University. Photos are
              auto-compressed under 300 KB.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {error}
            </div>
          )}

          {prohibitedMatch.matched && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
            >
              Blocked keyword detected (&ldquo;{prohibitedMatch.keyword}&rdquo; —{' '}
              {prohibitedMatch.category}). This item cannot be listed on PU Padosi.
            </div>
          )}

          {/* Photo Uploader (up to 3 photos) */}
          <div>
            <span className="block text-xs font-semibold text-slate-700">
              Item Photos (Up to {MAX_LISTING_PHOTOS})
            </span>

            <div className="mt-2 grid grid-cols-3 gap-3">
              {photos.map((photo, idx) => (
                <div
                  key={photo.previewUrl}
                  className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
                >
                  <img
                    src={photo.previewUrl}
                    alt={`Preview ${idx + 1}`}
                    className="aspect-square w-full object-cover"
                  />
                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                    {formatFileSizeKb(photo.file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removePhoto(idx)}
                    aria-label={`Remove photo ${idx + 1}`}
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-red-600 shadow hover:bg-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}

              {photos.length < MAX_LISTING_PHOTOS && (
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 bg-pu-surface p-3 text-center text-xs text-slate-600 transition hover:border-pu-navy hover:text-pu-navy">
                  {compressing ? (
                    <span>Compressing...</span>
                  ) : (
                    <>
                      <Camera className="h-5 w-5 text-pu-navy" />
                      <span className="font-semibold">Upload Photo</span>
                      <span className="text-[10px] text-slate-400">JPG, PNG, WebP</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={compressing}
                    onChange={(e) => void handleFileSelect(e)}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Item Title */}
          <div>
            <label htmlFor="item-title" className="block text-xs font-semibold text-slate-700">
              Item Title *
            </label>
            <input
              id="item-title"
              type="text"
              maxLength={80}
              placeholder="e.g., Casio fx-991ES Scientific Calculator"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            />
          </div>

          {/* Category */}
          <div>
            <label htmlFor="item-category" className="block text-xs font-semibold text-slate-700">
              Category *
            </label>
            <select
              id="item-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as ListingCategory)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
            >
              {LISTING_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Estimated Original Value (for damage / loss / non-return claim reference) */}
          <div>
            <label
              htmlFor="item-estimated-value"
              className="block text-xs font-semibold text-slate-700"
            >
              Estimated Original Value (₹) — Claim Reference (Optional)
            </label>
            <div className="relative mt-1.5">
              <IndianRupee className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="item-estimated-value"
                type="number"
                min={1}
                max={100000}
                step={1}
                placeholder="e.g., 1200"
                value={estimatedValueText}
                onChange={(e) => setEstimatedValueText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Helps protect lenders: recorded on the loan as reference value if the item is
              damaged, lost, or not returned.
            </p>
          </div>

          {/* Condition Pills */}
          <div>
            <span className="block text-xs font-semibold text-slate-700">Condition *</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {LISTING_CONDITIONS.map((cond) => (
                <button
                  key={cond}
                  type="button"
                  onClick={() => setCondition(cond)}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    condition === cond
                      ? 'bg-pu-navy text-white shadow-sm'
                      : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                  }`}
                >
                  {cond}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Sharing Option: Give Free / Lend (Free or Paid) / Sell */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-pu-surface p-4">
            <span className="block text-xs font-semibold text-slate-700">
              How do you want to share this item? *
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'give_free', label: 'Give Free' },
                  { id: 'lend', label: 'Lend' },
                  { id: 'sell', label: 'Sell' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectShareOption(opt.id)}
                  className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                    shareOption === opt.id
                      ? 'bg-pu-navy text-white shadow-sm'
                      : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {shareOption === 'lend' && (
              <div className="pt-1">
                <span className="block text-[11px] font-semibold text-slate-600">
                  Lending Terms *
                </span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectLendPricing('free')}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                      lendPricing === 'free'
                        ? 'bg-pu-gold text-pu-navy-dark shadow-sm'
                        : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                    }`}
                  >
                    Free Lend
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectLendPricing('paid')}
                    className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                      lendPricing === 'paid'
                        ? 'bg-pu-gold text-pu-navy-dark shadow-sm'
                        : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                    }`}
                  >
                    Paid (Rent)
                  </button>
                </div>
              </div>
            )}

            {showPriceInput && (
              <div className="pt-1">
                <label htmlFor="item-price" className="block text-xs font-semibold text-slate-700">
                  {shareOption === 'sell' ? 'Selling Price (₹) *' : 'Rental Price (₹) *'}
                </label>
                <div className="relative mt-1.5">
                  <IndianRupee className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="item-price"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    placeholder={shareOption === 'sell' ? 'e.g., 450' : 'e.g., 50'}
                    value={priceText}
                    onChange={(e) => handlePriceChange(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                    required
                  />
                </div>
              </div>
            )}

            {autoSwitchNotice && (
              <p
                role="status"
                className="rounded-xl border border-pu-navy/20 bg-pu-navy-soft px-3 py-2 text-xs font-semibold text-pu-navy"
              >
                {autoSwitchNotice}
              </p>
            )}
          </div>

          {/* Dynamic Max Lend Duration */}
          <div>
            <span className="block text-xs font-semibold text-slate-700">
              Max Lend Duration *
            </span>

            {isLifetimeMode ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed="true"
                  className="rounded-full bg-pu-gold px-4 py-1.5 text-xs font-bold text-pu-navy-dark shadow-sm"
                >
                  Lifetime
                </button>
              </div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-2">
                  {DURATION_PRESETS.map((preset) => {
                    const selected =
                      durationType === 'preset' && maxDurationHours === preset.hours;
                    return (
                      <button
                        key={preset.hours}
                        type="button"
                        onClick={() => {
                          setDurationType('preset');
                          setMaxDurationHours(preset.hours);
                        }}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                          selected
                            ? 'bg-pu-gold text-pu-navy-dark shadow-sm'
                            : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setDurationType('custom_date')}
                    className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      durationType === 'custom_date'
                        ? 'bg-pu-gold text-pu-navy-dark shadow-sm'
                        : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                    }`}
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                    Custom Date
                  </button>
                </div>

                {durationType === 'custom_date' && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-pu-surface p-3.5">
                    <label
                      htmlFor="available-until"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Available Until (Auto-expires after this date) *
                    </label>
                    <input
                      id="available-until"
                      type="datetime-local"
                      value={availableUntil}
                      onChange={(e) => setAvailableUntil(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none sm:w-auto"
                      required
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Once this date passes, your item automatically becomes unavailable to borrow.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Optional Included Accessories Checklist */}
          <div>
            <label htmlFor="accessory-input" className="block text-xs font-semibold text-slate-700">
              Included Accessories Checklist (Optional)
            </label>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Add parts both students should verify at pickup &amp; return (e.g., Charger, Cover, Cable).
            </p>
            <div className="mt-1.5 flex gap-2">
              <input
                id="accessory-input"
                type="text"
                maxLength={50}
                value={accessoryDraft}
                onChange={(e) => setAccessoryDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (accessoryDraft.trim().length >= 2) {
                      setAccessories((prev) => normalizeAccessories([...prev, accessoryDraft]));
                      setAccessoryDraft('');
                    }
                  }
                }}
                placeholder="e.g., Original Charger, Protective Case"
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
              />
              <button
                type="button"
                disabled={accessoryDraft.trim().length < 2 || accessories.length >= 12}
                onClick={() => {
                  setAccessories((prev) => normalizeAccessories([...prev, accessoryDraft]));
                  setAccessoryDraft('');
                }}
                className="rounded-xl border border-pu-navy bg-pu-navy-soft px-3.5 py-2 text-xs font-bold text-pu-navy hover:bg-pu-navy hover:text-white disabled:opacity-40"
              >
                + Add
              </button>
            </div>
            {accessories.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {accessories.map((acc) => (
                  <span
                    key={acc}
                    className="inline-flex items-center gap-1 rounded-full bg-pu-navy-soft px-2.5 py-1 text-[11px] font-semibold text-pu-navy"
                  >
                    {acc}
                    <button
                      type="button"
                      aria-label={`Remove accessory ${acc}`}
                      onClick={() =>
                        setAccessories((prev) => prev.filter((item) => item !== acc))
                      }
                      className="ml-0.5 text-slate-500 hover:text-red-700"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Description */}
          <div>
            <label htmlFor="item-description" className="block text-xs font-semibold text-slate-700">
              Description &amp; Notes *
            </label>
            <textarea
              id="item-description"
              rows={3}
              maxLength={600}
              placeholder="Mention condition, included accessories, and preferred meetup spot..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            />
          </div>

          <button
            type="submit"
            disabled={submitting || compressing || prohibitedMatch.matched}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <>
                <UploadCloud className="h-4 w-4 animate-pulse" />
                Publishing Resource...
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4 text-pu-gold-bright" />
                Post Resource
              </>
            )}
          </button>
        </form>
      </div>
    </AppShell>
  );
}
