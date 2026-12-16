"use client";
import { useRef, useState } from "react";

type DecodedVehicle = { vin: string; year: string; make: string; model: string; trim: string; warning: string | null };

async function photoData(file: File): Promise<string> {
  if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) throw new Error("Choose an image smaller than 15 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare the image.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch {
    throw new Error("Could not read this image. Choose a JPEG or PNG, or type the VIN.");
  } finally { URL.revokeObjectURL(url); }
}

export function VinIntake({ vin, onVinChange, onDecoded }: {
  vin: string; onVinChange: (vin: string) => void; onDecoded: (vehicle: DecodedVehicle) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  async function send(body: object) {
    const response = await fetch("/api/vehicles/vin", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "VIN lookup failed.");
    return payload;
  }
  async function decode(value: string) {
    const result = await send({ vin: value }) as DecodedVehicle;
    onDecoded(result);
    setStatus(result.warning ? "Verify decoded details. " + result.warning : "Vehicle details populated from NHTSA. Verify before saving.");
  }
  async function run(file?: File) {
    setBusy(true); setStatus("");
    try {
      let value = vin;
      if (file) {
        const result = await send({ image: await photoData(file) }) as { vin: string };
        value = result.vin;
        onVinChange(value);
      }
      await decode(value);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "VIN lookup failed.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  return <div className="wide-field">
    <label>VIN<input value={vin} disabled={busy} onChange={e => onVinChange(e.target.value.toUpperCase().replace(/\\s/g, ""))}
      maxLength={17} placeholder="Enter 17-character VIN" /></label>
    <div className="top-actions">
      <button type="button" className="button-secondary" disabled={busy || vin.length !== 17} onClick={() => void run()}>Decode VIN</button>
      <button type="button" className="button-secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Upload VIN photo</button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void run(file); }} />
    </div>
    <p className="field-hint">Photo reading sends the image to your configured vision provider. Use a clear photo of the VIN plate.</p>
    {(busy || status) && <p role="status" className="estimate-message">{busy ? "Reading vehicle details…" : status}</p>}
  </div>;
}
