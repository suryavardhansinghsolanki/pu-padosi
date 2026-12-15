import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  CalendarClock,
  Camera,
  CheckCircle2,
  Flashlight,
  IndianRupee,
  RefreshCw,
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

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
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

  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraResolution, setCameraResolution] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [flashSupported, setFlashSupported] = useState(false);
  const [flashOn, setFlashOn] = useState(false);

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
      setCameraResolution(null);
      setFlashSupported(false);
      setFlashOn(false);
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);
    setCameraResolution(null);
    setFlashSupported(false);
    setFlashOn(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera preview is unavailable here. Tap "Native Camera" below to shoot.');
      return;
    }

    async function startFullHdCamera() {
      const constraintTiers: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: { facingMode },
          audio: false,
        },
      ];

      let acquired: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const constraints of constraintTiers) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            break;
          }
        }
      }

      if (!acquired) {
        throw lastErr ?? new Error('Camera unavailable');
      }

      if (cancelled) {
        acquired.getTracks().forEach((track) => track.stop());
        return;
      }

      // Apply automatic continuous autofocus, exposure & white-balance + detect torch support
      const videoTrack = acquired.getVideoTracks()[0];
      if (videoTrack) {
        try {
          const caps = videoTrack.getCapabilities?.() as ExtendedTrackCapabilities | undefined;
          setFlashSupported(Boolean(caps?.torch));

          const autoTuning: Record<string, string> = {};
          if (caps?.focusMode?.includes('continuous')) autoTuning.focusMode = 'continuous';
          if (caps?.exposureMode?.includes('continuous')) autoTuning.exposureMode = 'continuous';
          if (caps?.whiteBalanceMode?.includes('continuous')) {
            autoTuning.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(autoTuning).length > 0) {
            await videoTrack.applyConstraints({
              advanced: [autoTuning],
            } as unknown as MediaTrackConstraints);
          }
        } catch {
          // Ignore hardware constraint rejections on devices without manual AF/AE/WB APIs
        }
        const settings = videoTrack.getSettings?.();
        if (settings?.width && settings?.height) {
          setCameraResolution(`${settings.width}×${settings.height}`);
        }
      }

      streamRef.current = acquired;
      if (videoRef.current) {
        videoRef.current.srcObject = acquired;
        void videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    }

    startFullHdCamera().catch(() => {
      if (!cancelled) {
        setCameraError(
          'Camera permission denied or no camera detected. Tap "Native Camera" below to take a live photo.',
        );
      }
    });

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [cameraModalOpen, facingMode]);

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

  async function processPhotoFiles(rawFiles: File[]) {
    setError(null);
    const candidates = rawFiles.filter((file) => isSupportedImageFile(file));
    if (candidates.length === 0) {
      setError('Unsupported photo format. Please capture a JPG, PNG, or WebP photo.');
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
      setError(err instanceof Error ? err.message : 'Could not process captured photo.');
    } finally {
      setCompressing(false);
    }
  }

  async function handleCameraInputSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await processPhotoFiles(files);
  }

  async function handleToggleFlash() {
    const videoTrack = streamRef.current?.getVideoTracks()[0];
    if (!videoTrack || !flashSupported) return;
    const nextFlash = !flashOn;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: nextFlash }],
      } as unknown as MediaTrackConstraints);
      setFlashOn(nextFlash);
    } catch {
      setFlashSupported(false);
      setFlashOn(false);
    }
  }

  function handleFlipCamera() {
    setFlashOn(false);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }

  /**
   * Computes a quick adaptive low-light filter when the live camera frame is dim,
   * leaving well-lit daytime shots untouched.
   */
  function getAdaptiveLightingFilter(video: HTMLVideoElement): string {
    try {
      const sample = document.createElement('canvas');
      sample.width = 32;
      sample.height = 32;
      const sCtx = sample.getContext('2d');
      if (!sCtx) return 'none';
      sCtx.drawImage(video, 0, 0, 32, 32);
      const { data } = sCtx.getImageData(0, 0, 32, 32);
      let lumaSum = 0;
      const pixelCount = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        lumaSum +=
          0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
      }
      const avgLuma = pixelCount > 0 ? lumaSum / pixelCount : 128;
      if (avgLuma < 75) return 'brightness(1.18) contrast(1.07) saturate(1.04)';
      if (avgLuma < 105) return 'brightness(1.09) contrast(1.05)';
      return 'none';
    } catch {
      return 'none';
    }
  }

  async function handleCaptureFromCamera() {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const width = video.videoWidth || 1920;
    const height = video.videoHeight || 1080;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = getAdaptiveLightingFilter(video);
    ctx.drawImage(video, 0, 0, width, height);
    ctx.filter = 'none';

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.95),
    );
    if (!blob) {
      setCameraError('Could not capture photo. Try again or tap "Native Camera".');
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
              Give free, lend (free or paid), or sell within Poornima University. Live Full HD
              camera photos ensure genuine items and auto-compress under 300 KB.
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

          {/* Live Camera Photo Capture (up to 3 photos, Full HD camera-only) */}
          <div>
            <span className="block text-xs font-semibold text-slate-700">
              Item Photos (Up to {MAX_LISTING_PHOTOS} — Live Camera Only)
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
                    onClick={() => setCameraModalOpen(true)}
                    className="flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-pu-navy/35 bg-pu-surface p-3 text-center text-xs text-slate-700 transition hover:border-pu-navy hover:bg-pu-navy-soft/40 hover:text-pu-navy disabled:opacity-50"
                  >
                    {compressing ? (
                      <span>Compressing...</span>
                    ) : (
                      <>
                        <Camera className="h-6 w-6 text-pu-navy" />
                        <span className="font-bold">Add Photo</span>
                        <span className="text-[10px] font-medium text-slate-500">Camera</span>
                      </>
                    )}
                  </button>

                  {/* Native camera-only fallback (File/Folder pickers paused so only live photos circulate) */}
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    disabled={compressing}
                    onChange={(e) => {
                      setCameraModalOpen(false);
                      void handleCameraInputSelect(e);
                    }}
                    className="hidden"
                    data-testid="photo-camera-input"
                  />
                </div>
              )}
            </div>

            {cameraModalOpen && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Shoot Item Photo"
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
              >
                <div className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-4 shadow-xl">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                        <Camera className="h-4 w-4 text-pu-navy" />
                        Shoot Item Photo
                      </h2>
                      <span className="rounded-full bg-pu-navy-soft px-2 py-0.5 text-[10px] font-bold text-pu-navy">
                        {cameraResolution ? `${cameraResolution} HD` : 'Full HD 1080p'}
                      </span>
                    </div>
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
                    <div className="relative overflow-hidden rounded-xl bg-black">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        onLoadedMetadata={(e) => {
                          const el = e.currentTarget;
                          if (el.videoWidth && el.videoHeight) {
                            setCameraResolution(`${el.videoWidth}×${el.videoHeight}`);
                          }
                        }}
                        className="aspect-video w-full object-cover"
                      />
                      <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/60 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                        {facingMode === 'environment' ? 'Back Camera' : 'Front Camera'} • Auto
                        Light
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {!cameraError && (
                      <>
                        <button
                          type="button"
                          disabled={!cameraReady}
                          onClick={handleFlipCamera}
                          aria-label="Flip Camera"
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:border-pu-navy hover:text-pu-navy disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Flip
                        </button>
                        <button
                          type="button"
                          disabled={!cameraReady || !flashSupported}
                          onClick={() => void handleToggleFlash()}
                          aria-label={flashOn ? 'Turn Flash Off' : 'Turn Flash On'}
                          title={
                            flashSupported
                              ? 'Toggle flashlight'
                              : 'Flashlight unavailable on this lens/browser'
                          }
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                            flashOn
                              ? 'border-pu-gold bg-pu-gold text-pu-navy-dark shadow-sm'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-pu-navy hover:text-pu-navy'
                          }`}
                        >
                          <Flashlight className="h-3.5 w-3.5" />
                          {flashOn ? 'Flash On' : 'Flash'}
                        </button>
                        <button
                          type="button"
                          disabled={!cameraReady}
                          onClick={() => void handleCaptureFromCamera()}
                          className="min-w-[140px] flex-1 rounded-xl bg-pu-navy px-4 py-2.5 text-xs font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                        >
                          {cameraReady ? 'Capture Photo' : 'Starting Full HD camera...'}
                        </button>
                      </>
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
