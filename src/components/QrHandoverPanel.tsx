import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  QrCode,
  RefreshCw,
  ScanLine,
  Upload,
} from 'lucide-react';
import {
  areAllAccessoriesChecked,
  confirmHandoverWithQrAndPhoto,
  issueHandoverQr,
  lenderAttestPickup,
  REQUIRED_PHOTO_ANGLES,
  saveLenderHandoverPhoto,
} from '../lib/loans';
import type { HandoverPhase, HandoverQrPayload, HandoverRecord, Loan } from '../types/database';

interface QrHandoverPanelProps {
  loan: Loan;
  phase: HandoverPhase;
  isLender: boolean;
  existingHandover: HandoverRecord | undefined;
  onCompleted: () => Promise<void>;
}

export function QrHandoverPanel({
  loan,
  phase,
  isLender,
  existingHandover,
  onCompleted,
}: QrHandoverPanelProps) {
  const scannerElementId = useId().replace(/:/g, '');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const mountedRef = useRef(true);
  const scanTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const accessories = useMemo(() => loan.accessories_snapshot ?? [], [loan.accessories_snapshot]);

  const [qrPayload, setQrPayload] = useState<HandoverQrPayload | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [checkedAccessories, setCheckedAccessories] = useState<string[]>([]);
  const [confirmedAngles, setConfirmedAngles] = useState<string[]>([]);

  const [borrowerPhoto, setBorrowerPhoto] = useState<File | null>(null);
  const [borrowerPreview, setBorrowerPreview] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [showFallbackConfirm, setShowFallbackConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Sync previously saved lender checklist & angle state when reloading
  useEffect(() => {
    if (!existingHandover) return;
    const savedAcc = isLender
      ? existingHandover.lender_checklist
      : existingHandover.borrower_checklist;
    const savedAngles = isLender
      ? existingHandover.lender_photo_angles
      : existingHandover.borrower_photo_angles;
    if (savedAcc && savedAcc.length > 0) setCheckedAccessories(savedAcc);
    if (savedAngles && savedAngles.length > 0) setConfirmedAngles(savedAngles);
  }, [existingHandover, isLender]);

  useEffect(() => {
    return () => {
      if (borrowerPreview) URL.revokeObjectURL(borrowerPreview);
    };
  }, [borrowerPreview]);

  useEffect(() => {
    if (!qrPayload) {
      setSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.floor(qrPayload.exp - Date.now() / 1000));
      setSecondsLeft(remaining);
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [qrPayload]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scanTimerRef.current !== null) {
        window.clearTimeout(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      const instance = scannerRef.current;
      if (instance) {
        void instance.stop().catch(() => {});
        scannerRef.current = null;
      }
    };
  }, []);

  const allAccessoriesOk = areAllAccessoriesChecked(accessories, checkedAccessories);
  const allAnglesOk = REQUIRED_PHOTO_ANGLES.every((a) => confirmedAngles.includes(a.id));
  const evidenceChecklistReady = allAccessoriesOk && allAnglesOk;

  function toggleAccessory(item: string) {
    setCheckedAccessories((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item],
    );
  }

  function toggleAngle(angleId: string) {
    setConfirmedAngles((prev) =>
      prev.includes(angleId) ? prev.filter((x) => x !== angleId) : [...prev, angleId],
    );
  }

  async function handleLenderPhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || inFlightRef.current) return;
    if (!evidenceChecklistReady) {
      setError('Confirm required photo angles and all listed accessories first.');
      return;
    }
    inFlightRef.current = true;
    setError(null);
    setBusy(true);
    try {
      await saveLenderHandoverPhoto(loan.id, phase, file, checkedAccessories, confirmedAngles);
      await onCompleted();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Could not upload condition photo.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function handleGenerateQr() {
    if (inFlightRef.current) return;
    if (!evidenceChecklistReady) {
      setError('Confirm required photo angles and all listed accessories first.');
      return;
    }
    inFlightRef.current = true;
    setError(null);
    setBusy(true);
    try {
      const payload = await issueHandoverQr(loan.id, phase);
      const dataUrl = await QRCode.toDataURL(
        JSON.stringify({
          v: payload.v,
          loan_id: payload.loan_id,
          phase: payload.phase,
          nonce: payload.nonce,
          exp: payload.exp,
          sig: payload.sig,
        }),
        { width: 240, margin: 2 },
      );
      if (mountedRef.current) {
        setQrPayload(payload);
        setQrDataUrl(dataUrl);
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Could not generate QR code.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function handleLenderAttestPickup() {
    if (inFlightRef.current) return;
    if (!existingHandover?.lender_photo_path) {
      setError('Upload your condition photo in Step 1 before confirming handover.');
      return;
    }
    if (!evidenceChecklistReady) {
      setError('Confirm required photo angles and all listed accessories first.');
      return;
    }
    inFlightRef.current = true;
    setError(null);
    setBusy(true);
    try {
      await lenderAttestPickup(
        loan.id,
        existingHandover.lender_photo_path,
        checkedAccessories,
        confirmedAngles,
      );
      if (mountedRef.current) setShowFallbackConfirm(false);
      await onCompleted();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Could not record attested handover.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function handleCopyToken() {
    if (!qrPayload) return;
    const raw = JSON.stringify({
      v: qrPayload.v,
      loan_id: qrPayload.loan_id,
      phase: qrPayload.phase,
      nonce: qrPayload.nonce,
      exp: qrPayload.exp,
      sig: qrPayload.sig,
    });
    try {
      await navigator.clipboard.writeText(raw);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      if (mountedRef.current) {
        setError('Clipboard copy failed. Copy the token JSON manually instead.');
      }
    }
  }

  function handleSelectBorrowerPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (borrowerPreview) URL.revokeObjectURL(borrowerPreview);
    setBorrowerPhoto(file);
    setBorrowerPreview(URL.createObjectURL(file));
    setError(null);
  }

  async function submitScannedQr(rawText: string) {
    if (inFlightRef.current) return;
    if (!borrowerPhoto) {
      setError('Upload your condition photo first before scanning or confirming.');
      return;
    }
    if (!evidenceChecklistReady) {
      setError('Confirm required photo angles and all listed accessories first.');
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await confirmHandoverWithQrAndPhoto(
        loan.id,
        phase,
        rawText,
        borrowerPhoto,
        checkedAccessories,
        confirmedAngles,
      );
      if (mountedRef.current) setManualToken('');
      await onCompleted();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'QR handover verification failed.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function startCameraScan() {
    if (scanning || inFlightRef.current) return;
    if (!borrowerPhoto) {
      setError('Take/upload your condition photo first, then scan the QR code.');
      return;
    }
    if (!evidenceChecklistReady) {
      setError('Confirm required photo angles and all listed accessories first.');
      return;
    }
    setError(null);
    setScanning(true);

    if (scanTimerRef.current !== null) window.clearTimeout(scanTimerRef.current);
    scanTimerRef.current = window.setTimeout(async () => {
      if (!mountedRef.current) return;
      try {
        const scanner = new Html5Qrcode(scannerElementId);
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          async (decodedText) => {
            await scanner.stop().catch(() => {});
            scannerRef.current = null;
            if (mountedRef.current) setScanning(false);
            await submitScannedQr(decodedText);
          },
          () => {},
        );
      } catch (err) {
        if (!mountedRef.current) return;
        setScanning(false);
        setError(
          err instanceof Error
            ? `Camera unavailable (${err.message}). Use the QR token paste box below.`
            : 'Camera unavailable. Use the QR token paste box below.',
        );
      }
    }, 60);
  }

  async function stopCameraScan() {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (scannerRef.current) {
      await scannerRef.current.stop().catch(() => {});
      scannerRef.current = null;
    }
    setScanning(false);
  }

  const phaseTitle =
    phase === 'pickup' ? 'Pickup Handover (QR + Photos)' : 'Return Handover (QR + Photos)';
  const hasLenderPhoto = Boolean(existingHandover?.lender_photo_path);

  function renderChecklistSection() {
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div>
          <p className="flex items-center gap-1.5 font-bold text-slate-900">
            <ClipboardCheck className="h-4 w-4 text-pu-navy" />
            Required Photo Angles ({phase === 'pickup' ? 'Pickup' : 'Return'})
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Verify both angles are clearly visible in your condition photo:
          </p>
          <div className="mt-2 space-y-1.5">
            {REQUIRED_PHOTO_ANGLES.map((angle) => (
              <label key={angle.id} className="flex cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={confirmedAngles.includes(angle.id)}
                  onChange={() => toggleAngle(angle.id)}
                  className="h-4 w-4 rounded border-slate-300 text-pu-navy focus:ring-pu-navy"
                />
                <span>{angle.label}</span>
              </label>
            ))}
          </div>
        </div>

        {accessories.length > 0 && (
          <div className="border-t border-slate-100 pt-2.5">
            <p className="font-bold text-slate-900">
              Accessories Checklist ({checkedAccessories.length}/{accessories.length})
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Confirm every accessory listed for this item is present before completing handover:
            </p>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {accessories.map((acc) => (
                <label key={acc} className="flex cursor-pointer items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={checkedAccessories.includes(acc)}
                    onChange={() => toggleAccessory(acc)}
                    className="h-4 w-4 rounded border-slate-300 text-pu-navy focus:ring-pu-navy"
                  />
                  <span>{acc}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-4 rounded-2xl border border-pu-navy/25 bg-white p-5 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-pu-navy">
          <QrCode className="h-4 w-4 text-pu-gold" />
          {phaseTitle}
        </h2>
        <span className="rounded-full bg-pu-navy-soft px-2.5 py-0.5 text-[11px] font-bold text-pu-navy">
          Single-Use • 2 Min Expiry
        </span>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {isLender ? (
        <div className="space-y-4 text-xs">
          {renderChecklistSection()}

          <div className="rounded-xl bg-pu-surface p-3.5">
            <p className="font-bold text-slate-900">Step 1: Lender Condition Photo</p>
            <p className="mt-0.5 text-slate-600">
              Capture the item&apos;s current condition before handing over / receiving return.
            </p>
            {existingHandover?.lenderPhotoUrl ? (
              <div className="mt-2.5 flex items-center gap-3">
                <img
                  src={existingHandover.lenderPhotoUrl}
                  alt="Lender condition"
                  className="h-16 w-16 rounded-lg border border-slate-200 object-cover"
                />
                <span className="inline-flex items-center gap-1 font-semibold text-green-700">
                  <CheckCircle2 className="h-4 w-4" />
                  Photo saved
                </span>
              </div>
            ) : null}

            <label
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-pu-navy bg-white px-3.5 py-2 font-bold text-pu-navy ${
                busy || !evidenceChecklistReady
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer hover:bg-pu-navy-soft'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              {hasLenderPhoto ? 'Replace Condition Photo' : 'Upload Condition Photo'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy || !evidenceChecklistReady}
                onChange={(e) => void handleLenderPhotoUpload(e)}
                className="hidden"
              />
            </label>
            {!evidenceChecklistReady && (
              <p className="mt-1.5 text-[11px] text-amber-800">
                Check required photo angles and all accessories above to unlock photo upload.
              </p>
            )}
          </div>

          <div className="rounded-xl bg-pu-surface p-3.5">
            <p className="font-bold text-slate-900">Step 2: Show 2-Minute Handover QR (Primary)</p>
            <p className="mt-0.5 text-slate-600">
              Ask the borrower to scan this QR code at your public campus meetup spot.
            </p>

            <button
              type="button"
              disabled={busy || !hasLenderPhoto || !evidenceChecklistReady}
              onClick={() => void handleGenerateQr()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2.5 font-bold text-white shadow-sm hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {qrDataUrl ? 'Regenerate 2-Min QR' : 'Generate 2-Min Handover QR'}
            </button>

            {qrDataUrl && qrPayload && (
              <div className="mt-4 flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-4">
                <img src={qrDataUrl} alt="Handover QR code" className="h-48 w-48" />
                <p
                  className={`mt-2 text-xs font-bold ${
                    secondsLeft > 0 ? 'text-pu-navy' : 'text-red-600'
                  }`}
                >
                  {secondsLeft > 0
                    ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(
                        secondsLeft % 60,
                      ).padStart(2, '0')}`
                    : 'QR expired — click Regenerate'}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                >
                  <Copy className="h-3 w-3" />
                  {copied ? 'Copied Token!' : 'Copy QR Token (Fallback)'}
                </button>
              </div>
            )}

            {/* Phase 2 Fallback when borrower refuses/cannot scan */}
            {phase === 'pickup' && loan.status === 'accepted' && (
              <div className="mt-4 border-t border-slate-200 pt-3">
                {!showFallbackConfirm ? (
                  <button
                    type="button"
                    disabled={busy || !hasLenderPhoto || !evidenceChecklistReady}
                    onClick={() => setShowFallbackConfirm(true)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800 hover:underline disabled:opacity-40"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Borrower won&apos;t scan QR? Confirm Handed Over (Fallback)
                  </button>
                ) : (
                  <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                    <p className="font-bold">Attested Pickup Fallback (24h Confirmation Window)</p>
                    <p className="text-[11px] leading-relaxed">
                      Only use this after physically handing the item over when the borrower cannot or
                      will not scan the QR. They will be notified immediately and given{' '}
                      <strong>24 hours</strong> to confirm receipt or dispute (&ldquo;Not received /
                      Not as described&rdquo;). This method is flagged as{' '}
                      <code>lender_attested</code> for admins.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy || !hasLenderPhoto || !evidenceChecklistReady}
                        onClick={() => void handleLenderAttestPickup()}
                        className="rounded-lg bg-amber-700 px-3 py-1.5 font-bold text-white hover:bg-amber-800 disabled:opacity-50"
                      >
                        Confirm Handed Over
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowFallbackConfirm(false)}
                        className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-900"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-xs">
          {renderChecklistSection()}

          <div className="rounded-xl bg-pu-surface p-3.5">
            <p className="font-bold text-slate-900">Step 1: Borrower Condition Photo</p>
            <p className="mt-0.5 text-slate-600">
              Take or upload a photo of the item right now before scanning the lender&apos;s QR.
            </p>
            {borrowerPreview && (
              <img
                src={borrowerPreview}
                alt="Borrower condition preview"
                className="mt-2.5 h-20 w-20 rounded-lg border border-slate-200 object-cover"
              />
            )}
            <label className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-pu-navy bg-white px-3.5 py-2 font-bold text-pu-navy hover:bg-pu-navy-soft">
              <Camera className="h-3.5 w-3.5" />
              {borrowerPhoto ? 'Change Photo' : 'Add Condition Photo'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={handleSelectBorrowerPhoto}
                className="hidden"
              />
            </label>
          </div>

          <div className="space-y-3 rounded-xl bg-pu-surface p-3.5">
            <p className="font-bold text-slate-900">Step 2: Scan Lender QR Code</p>

            {!scanning ? (
              <button
                type="button"
                disabled={busy || !borrowerPhoto || !evidenceChecklistReady}
                onClick={() => void startCameraScan()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2.5 font-bold text-white shadow-sm hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ScanLine className="h-4 w-4 text-pu-gold-bright" />
                Open Camera &amp; Scan QR
              </button>
            ) : (
              <div className="space-y-2">
                <div id={scannerElementId} className="overflow-hidden rounded-xl bg-black" />
                <button
                  type="button"
                  onClick={() => void stopCameraScan()}
                  className="rounded-lg bg-slate-200 px-3 py-1.5 font-semibold text-slate-800"
                >
                  Stop Camera
                </button>
              </div>
            )}

            <div className="border-t border-slate-200 pt-3">
              <label
                htmlFor="manual-qr-token"
                className="block text-[11px] font-semibold text-slate-600"
              >
                Or paste QR token (if camera is unavailable)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="manual-qr-token"
                  type="text"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder='{"v":1,"loan_id":...}'
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !manualToken.trim() || !borrowerPhoto || !evidenceChecklistReady}
                  onClick={() => void submitScannedQr(manualToken)}
                  className="rounded-xl bg-pu-gold px-3.5 py-2 font-bold text-pu-navy-dark disabled:opacity-50"
                >
                  {busy ? 'Verifying...' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
