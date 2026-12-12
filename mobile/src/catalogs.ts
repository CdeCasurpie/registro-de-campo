export type Option = { id: string; name: string };
export type Choice = { id: string | null; name: string };
export type PenaltyChoice = { id: string; code: string; description: string };
type ContractorLink = { department_id: string; contractor_id: string };

export type Catalogs = {
  departments: Option[];
  contractors: Option[];
  contractorLinks: ContractorLink[];
  penalties: PenaltyChoice[];
};

export const emptyCatalogs: Catalogs = { departments: [], contractors: [], contractorLinks: [], penalties: [] };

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

export function parseCatalogs(data: unknown): Catalogs {
  if (!data || typeof data !== "object" || !("departments" in data) || !("contractors" in data)
    || !options(data.departments) || !options(data.contractors)) {
    throw new Error("Catálogos no válidos.");
  }
  const contractorLinks = "contractor_links" in data ? data.contractor_links : [];
  const optionsForPenalty = "penalties" in data ? data.penalties : [];
  if (!relations(contractorLinks) || !penalties(optionsForPenalty)) throw new Error("Catálogos no válidos.");
  return { departments: data.departments, contractors: data.contractors, contractorLinks, penalties: optionsForPenalty };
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
