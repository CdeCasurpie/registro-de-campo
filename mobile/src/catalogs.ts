export type Option = { id: string; name: string };
export type Choice = { id: string | null; name: string };
export type PenaltyChoice = { id: string; code: string; description: string };
type ContractorLink = { department_id: string; contractor_id: string };
type ContractorEmail = { contractor_id: string; email: string };

export type Catalogs = {
  departments: Option[];
  contractors: Option[];
  contractorLinks: ContractorLink[];
  penalties: PenaltyChoice[];
  contractorEmails: ContractorEmail[];
};

export const emptyCatalogs: Catalogs = {
  departments: [], contractors: [], contractorLinks: [], penalties: [], contractorEmails: [],
};

function options(data: unknown): data is Option[] {
  return Array.isArray(data) && data.every(item => typeof item?.id === "string" && typeof item?.name === "string");
}

function relations(data: unknown): data is ContractorLink[] {
  return Array.isArray(data) && data.every(item =>
    typeof item?.department_id === "string" && typeof item?.contractor_id === "string");
}

function penalties(data: unknown): data is PenaltyChoice[] {
  return Array.isArray(data) && data.every(item => typeof item?.id === "string"
    && typeof item?.code === "string" && typeof item?.description === "string");
}

export function sortPenaltyChoices(items: readonly PenaltyChoice[]): PenaltyChoice[] {
  const parts = (code: string) => /^[0-9]+(?:\.[0-9]+)+$/.test(code)
    ? code.split(".").map(part => part.replace(/^0+(?=[0-9])/, ""))
    : null;
  const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return items.map(item => ({ item, parts: parts(item.code) })).sort((a, b) => {
    if (a.parts && b.parts) {
      // Equal-length digit strings sort numerically without losing precision on long codes.
      for (let i = 0; i < Math.min(a.parts.length, b.parts.length); i++) {
        const order = a.parts[i].length - b.parts[i].length || compareText(a.parts[i], b.parts[i]);
        if (order) return order;
      }
      if (a.parts.length !== b.parts.length) return a.parts.length - b.parts.length;
    } else if (a.parts || b.parts) {
      return a.parts ? -1 : 1;
    }
    return compareText(a.item.code, b.item.code);
  }).map(({ item }) => item);
}

function emailOptions(data: unknown, contractors: Option[]): ContractorEmail[] {
  if (!Array.isArray(data)) return [];
  const ids = new Set(contractors.map(option => option.id));
  const seen = new Map<string, Set<string>>();
  return data.flatMap(item => {
    if (typeof item?.contractor_id !== "string" || !ids.has(item.contractor_id) || typeof item.email !== "string"
      || item.email.length > 254 || /\s/.test(item.email)
      || !/^[^@<>,;]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(item.email)) return [];
    const addresses = seen.get(item.contractor_id) ?? new Set<string>();
    const key = item.email.toLowerCase();
    if (addresses.has(key) || addresses.size >= 30) return [];
    addresses.add(key);
    seen.set(item.contractor_id, addresses);
    return [{ contractor_id: item.contractor_id, email: item.email }];
  });
}

export function parseCatalogs(data: unknown): Catalogs {
  if (!data || typeof data !== "object" || !("departments" in data) || !("contractors" in data)
    || !options(data.departments) || !options(data.contractors)) {
    throw new Error("Catálogos no válidos.");
  }
  const contractorLinks = "contractor_links" in data ? data.contractor_links : [];
  const optionsForPenalty = "penalties" in data ? data.penalties : [];
  if (!relations(contractorLinks) || !penalties(optionsForPenalty)) throw new Error("Catálogos no válidos.");
  return {
    departments: data.departments, contractors: data.contractors, contractorLinks, penalties: optionsForPenalty,
    contractorEmails: emailOptions("contractor_emails" in data ? data.contractor_emails : null, data.contractors),
  };
}

export function emailsForContractor(catalogs: Catalogs, contractor: Choice): string[] {
  if (!contractor.id) return [];
  return catalogs.contractorEmails.filter(contact => contact.contractor_id === contractor.id).map(contact => contact.email);
}

export function contractorsForDepartment(catalogs: Catalogs, departmentId: string | null) {
  if (!departmentId) return [];
  const ids = new Set(catalogs.contractorLinks.filter(link => link.department_id === departmentId)
    .map(link => link.contractor_id));
  return catalogs.contractors.filter(option => ids.has(option.id));
}

export function contractorAfterDepartmentChange(catalogs: Catalogs, previous: Choice, next: Choice, contractor: Choice): Choice {
  if (previous.id === next.id || !contractor.id
    || contractorsForDepartment(catalogs, next.id).some(option => option.id === contractor.id)) return contractor;
  return { id: null, name: "" };
}
