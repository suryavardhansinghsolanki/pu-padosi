import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type InputHTMLAttributes,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  CalendarClock,
  Camera,
  CheckCircle2,
  FileImage,
  FolderOpen,
  IndianRupee,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import {
  compressListingPhoto,
  formatFileSizeKb,
  isSupportedImageFile,
  MAX_LISTING_PHOTOS,
} from '../lib/imageCompression';
import {
  createListing,
  createListingSchema,
  DURATION_PRESETS,
} from '../lib/listings';
import { detectPaymentPattern, isFreeSharingMode } from '../lib/safety';
import { findProhibitedItemMatch, PROHIBITED_ITEM_RULES } from '../lib/prohibitedItems';
import { toDateTimeLocalValue } from '../lib/requests';
import {
  LISTING_CATEGORIES,
  LISTING_CONDITIONS,
  type ListingCategory,
  type ListingCondition,
  type ListingMode,
  type TrustTier,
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
  const [minBorrowerTier, setMinBorrowerTier] = useState<TrustTier>('New');
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);

  const [photoSourceOpen, setPhotoSourceOpen] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, [photos]);

  useEffect(() => {
    if (!cameraModalOpen) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      setCameraReady(false);
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera preview is unavailable here. Use "Native Camera" or File/Folder.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('Camera permission denied or no camera detected. Use "Native Camera" or File/Folder.');
        }
      });

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [cameraModalOpen]);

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

  async function processPhotoFiles(rawFiles: File[], options: { fromFolder?: boolean } = {}) {
    setError(null);
    setPhotoSourceOpen(false);
    const candidates = options.fromFolder
      ? rawFiles.filter((file) => isSupportedImageFile(file))
      : rawFiles;

    if (candidates.length === 0) {
      if (options.fromFolder) {
        setError('No JPG, PNG, or WebP images found in the selected folder.');
      }
      return;
    }

    const remainingSlots = MAX_LISTING_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setError(`You can upload up to ${MAX_LISTING_PHOTOS} photos per item.`);
      return;
    }

    setCompressing(true);
    try {
      const additions: SelectedPhoto[] = [];
      for (const rawFile of candidates.slice(0, remainingSlots)) {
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

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>, fromFolder = false) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await processPhotoFiles(files, { fromFolder });
  }

  async function handleCaptureFromCamera() {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9),
    );
    if (!blob) {
      setCameraError('Could not capture photo. Try again or use Native Camera.');
      return;
    }

    const capturedFile = new File([blob], `camera-${Date.now()}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
    setCameraModalOpen(false);
    await processPhotoFiles([capturedFile]);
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
      minBorrowerTier,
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
                <div className="relative">
                  <button
                    type="button"
                    disabled={compressing}
                    onClick={() => setPhotoSourceOpen((prev) => !prev)}
                    aria-expanded={photoSourceOpen}
                    aria-haspopup="menu"
                    className="flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 bg-pu-surface p-3 text-center text-xs text-slate-600 transition hover:border-pu-navy hover:text-pu-navy disabled:opacity-50"
                  >
                    {compressing ? (
                      <span>Compressing...</span>
                    ) : (
                      <>
                        <Camera className="h-5 w-5 text-pu-navy" />
                        <span className="font-semibold">Add Photo</span>
                        <span className="text-[10px] text-slate-400">
                          Camera • File • Folder
                        </span>
                      </>
                    )}
                  </button>

                  {/* Hidden inputs for Camera (mobile native fallback), File, and Folder */}
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    disabled={compressing}
                    onChange={(e) => {
                      setCameraModalOpen(false);
                      void handleFileSelect(e);
                    }}
                    className="hidden"
                    data-testid="photo-camera-input"
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={compressing}
                    onChange={(e) => void handleFileSelect(e)}
                    className="hidden"
                    data-testid="photo-file-input"
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={compressing}
                    onChange={(e) => void handleFileSelect(e, true)}
                    className="hidden"
                    data-testid="photo-folder-input"
                    {...({ webkitdirectory: '' } as InputHTMLAttributes<HTMLInputElement>)}
                  />
                </div>
              )}
            </div>

            {photoSourceOpen && photos.length < MAX_LISTING_PHOTOS && (
              <div
                role="menu"
                aria-label="Choose photo source"
                className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl border border-pu-navy/20 bg-pu-surface p-2 shadow-sm"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPhotoSourceOpen(false);
                    setCameraModalOpen(true);
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg bg-white px-2 py-2.5 text-xs font-semibold text-pu-navy shadow-sm transition hover:bg-pu-navy hover:text-white"
                >
                  <Camera className="h-4 w-4" />
                  <span>Camera</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPhotoSourceOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg bg-white px-2 py-2.5 text-xs font-semibold text-pu-navy shadow-sm transition hover:bg-pu-navy hover:text-white"
                >
                  <FileImage className="h-4 w-4" />
                  <span>File</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPhotoSourceOpen(false);
                    folderInputRef.current?.click();
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg bg-white px-2 py-2.5 text-xs font-semibold text-pu-navy shadow-sm transition hover:bg-pu-navy hover:text-white"
                >
                  <FolderOpen className="h-4 w-4" />
                  <span>Folder</span>
                </button>
              </div>
            )}

            {cameraModalOpen && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Shoot Item Photo"
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
              >
                <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Camera className="h-4 w-4 text-pu-navy" />
                      Shoot Item Photo
                    </h2>
                    <button
                      type="button"
                      onClick={() => setCameraModalOpen(false)}
                      aria-label="Close camera"
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {cameraError ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {cameraError}
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-xl bg-black">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="aspect-[4/3] w-full object-cover"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {!cameraError && (
                      <button
                        type="button"
                        disabled={!cameraReady}
                        onClick={() => void handleCaptureFromCamera()}
                        className="flex-1 rounded-xl bg-pu-navy px-4 py-2.5 text-xs font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                      >
                        {cameraReady ? 'Capture Photo' : 'Starting camera...'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="rounded-xl border border-pu-navy bg-pu-navy-soft px-3.5 py-2.5 text-xs font-bold text-pu-navy hover:bg-pu-navy hover:text-white"
                    >
                      Native Camera
                    </button>
                  </div>
                </div>
              </div>
            )}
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
              Estimated Original Value (₹) — Reference Value, Not Compensation (Optional)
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
              Reference value only (not compensation, deposit, or insurance): helps set fair trust
              limits and admin dispute context.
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

          {isFreeSharingMode(resolvedListingMode) &&
            detectPaymentPattern(`${title} ${description}`) && (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
              >
                <p className="font-bold">Free Sharing Reminder</p>
                <p className="mt-0.5">
                  This listing is set to a free mode. Never ask borrowers for money, UPI, or
                  deposits on free loans — switch to Paid Rent or Sell above if you intend to
                  charge.
                </p>
              </div>
            )}

          {/* Optional Minimum Borrower Trust Tier */}
          <div>
            <label htmlFor="min-borrower-tier" className="block text-xs font-semibold text-slate-700">
              Minimum Borrower Trust Tier (Optional)
            </label>
            <select
              id="min-borrower-tier"
              value={minBorrowerTier}
              onChange={(e) => setMinBorrowerTier(e.target.value as TrustTier)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
            >
              <option value="New">New — Open to all verified students</option>
              <option value="Regular">Regular — 2+ completed loans &amp; 75%+ on-time</option>
              <option value="Trusted">Trusted — 5+ completed loans &amp; 90%+ on-time</option>
            </select>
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
