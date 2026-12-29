import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/vehicles/vin/route";

vi.mock("@/src/lib/staff-auth", () => ({ requireStaff: async () => "staff-test" }));
vi.mock("@/src/lib/ai-config", () => ({
  aiEndpoint: () => ({ baseUrl: "https://vision.example", apiKey: "test", model: "test-vision" }),
  samplingFor: () => ({})
}));

const vin = "5UXWX7C50BA075472";
const image = "data:image/jpeg;base64,AA==";
const vpic = "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/" + vin + "?format=json";
const decoded = { vin, year: "2011", make: "BMW", model: "X3", trim: "", warning: null };
const fetchMock = vi.fn();
const request = (body: object) => new NextRequest("http://localhost/api/vehicles/vin", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});
const vehicleResponse = () => Response.json({ Results: [
  { ModelYear: "2011", Make: "BMW", Model: "X3", ErrorCode: "0" }
] });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("VIN intake API", () => {
  it("returns a normalized VIN string and vehicle details for typed input", async () => {
    fetchMock.mockResolvedValueOnce(vehicleResponse());

    const response = await POST(request({ vin: " " + vin.toLowerCase() + " " }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(decoded);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(vpic, expect.any(Object));
  });

  it("returns a VIN string from a photo, then keeps it a string after decode", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: JSON.stringify({ vin }) } }]
    })).mockResolvedValueOnce(vehicleResponse());

    const extracted = await POST(request({ image }));
    expect(extracted.status).toBe(200);
    const photoVin = await extracted.json();
    expect(photoVin).toEqual({ vin });

    const response = await POST(request(photoVin));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(decoded);
    expect(fetchMock).toHaveBeenNthCalledWith(1, "https://vision.example/chat/completions", expect.any(Object));
    expect(fetchMock).toHaveBeenNthCalledWith(2, vpic, expect.any(Object));
  });

  it("rejects a result the vision provider cannot read without calling NHTSA", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: '{"vin":null}' } }]
    }));

    const response = await POST(request({ image }));

    expect(response.status).toBe(422);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
