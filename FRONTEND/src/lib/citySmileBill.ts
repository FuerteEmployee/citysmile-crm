import { resolveImageUrl } from "./resolveImageUrl";
import { settingOn } from "./invoiceDisplay";

// City Smile "Bill of Supply" PDF format: the clinic's fixed letterhead text.
// Company name, address, phone and GSTIN are read from Setup > Settings >
// Company Information first; the values below are used only when a setting is
// empty. Doctors, tagline, clinic timing and the default declaration are not in
// Settings, so they are edited here.
export const CITY_SMILE_BILL = {
  companyName: "CITY SMILE PRIVATE LIMITED",
  tagline: "Citysmile – A Dental & Aesthetic Clinic",
  addressLines: [
    "Office-301, 3rd Floor, Fortune Experia, Ambika Township,",
    "Nr. Shyamal Skylife, Rajkot, Gujarat – 360004",
  ],
  phone: "+91 89809 11311",
  gstin: "24AAOCC1655L1ZE",
  state: "Gujarat",
  doctors: ["Dr. Jemikumar Khant", "Dr. Priya Khant"],
  // Healthcare services SAC, printed when an item has no HSN/SAC of its own.
  defaultSac: "9993",
  clinicTiming: "Clinic timing: Mon–Sat 09:30 am to 08:30 pm | Sunday 10:00 am to 01:00 pm",
  // Printed when the invoice's Terms & Conditions box is empty.
  declaration: [
    "Supply of healthcare services by a clinical establishment – exempt from GST vide Notification No. 12/2017-Central Tax (Rate), Sl. No. 74 (Heading 9993). No GST has been charged.",
    "Bill of Supply issued under Section 31(3)(c) of the CGST Act, 2017. The registered person is not eligible to collect tax on this supply.",
    "Subject to Rajkot jurisdiction.",
  ],
};

export interface BillCompany {
  name: string;
  addressLines: string[];
  phone: string;
  gstin: string;
  state: string;
  signatureUrl?: string;
}

/**
 * Letterhead for the Bill of Supply: Settings first, City Smile defaults otherwise.
 * The signature (Setup > Settings > PDF > "Show PDF Signature on Invoice") is made
 * absolute because Print/Download open the page from a blob: URL.
 */
export const getBillCompany = (get: (key: string) => string | undefined): BillCompany => {
  const s = (k: string) => String(get(k) ?? "").trim();
  const cityLine = [s("compCity"), [s("compState"), s("compZip")].filter(Boolean).join(" – ")].filter(Boolean).join(", ");
  const addressLines = s("compAddress")
    ? [...s("compAddress").split(/\r?\n|<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean), cityLine].filter(Boolean)
    : CITY_SMILE_BILL.addressLines;
  let signatureUrl = "";
  const sig = resolveImageUrl(s("pdfSignatureImage"));
  if (sig && settingOn(s("pdfShowSignatureInvoice"))) {
    try {
      signatureUrl = new URL(sig, window.location.origin).href;
    } catch {
      signatureUrl = sig;
    }
  }
  return {
    name: s("companyName") || CITY_SMILE_BILL.companyName,
    addressLines,
    phone: s("compPhone") || CITY_SMILE_BILL.phone,
    gstin: s("compVat") || CITY_SMILE_BILL.gstin,
    state: s("compState") || CITY_SMILE_BILL.state,
    signatureUrl,
  };
};
