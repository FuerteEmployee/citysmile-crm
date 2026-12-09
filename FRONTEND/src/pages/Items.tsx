import { useState, useMemo, useEffect, useRef } from "react";
import { useOpenCreateModal } from "@/hooks/useOpenCreateModal";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Search, Layers,
  Package, Edit, Zap } from "lucide-react";
import { ExportButton } from "@/components/ui/export-button";
import { ImportDialog, type ImportColumn } from "@/components/ui/import-dialog";
import { TableActions } from "@/components/TableActions";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { itemService } from "@/api/services/item.service";
import { financeService } from "@/api/services/finance.service";
import { customFieldService } from "@/api/services/custom-field.service";
import { usePermissions } from "@/hooks/usePermissions";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonTableRows } from "@/components/ui/skeleton-table-rows";
import { useCurrency } from "@/context/CurrencyContext";
import { isTrinetraPilotUser } from "@/lib/trinetraPilot";
import { hrmsbranchService } from "@/hrms/services/hrmsbranchService";
import { TableContainer, Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty, TablePagination } from "@/components/ui/table";
import { defaultPageSize } from "@/lib/tablePageSize";
import { isProcurementTypesEnabled } from "@/lib/procurement";
import { procurementService } from "@/api/services/procurement.service";
import { itemGstPercent } from "@/components/ItemSelect";

const ITEM_IMPORT_COLUMNS: ImportColumn[] = [
  { key: "Item Name", sample: "Laptop Stand", required: true, core: true },
  { key: "Group", sample: "Accessories", core: true },
  { key: "Description", sample: "Aluminium adjustable laptop stand", core: true },
  { key: "Quantity", sample: 10, core: true },
  { key: "Rate", sample: 1200, core: true },
  { key: "Amount", sample: 12000, core: true },
  { key: "Unit", sample: "Nos", core: true },
  { key: "Tax", sample: "GST 18%", core: true },
  { key: "HSN/SAC", sample: "8473", core: true },
  { key: "Branch", sample: "Mumbai", core: true },
  { key: "Long Description", sample: "Premium aluminium stand with cable management", core: false },
  { key: "Procurement Type", sample: "READY", core: false },
  { key: "Category", sample: "Hydraulics", core: false },
  { key: "Subcategory", sample: "Valves", core: false },
  { key: "Cess Rate", sample: 0, core: false },
  { key: "Tax Inclusive", sample: "No", core: false },
];

// Number from a form value: blank or non-numeric → fallback (0 stays 0).
const numOr = (v: any, fallback: number) =>
  v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? fallback : Number(v);

const Items = () => {
  const { symbol } = useCurrency();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  const [branchFilter, setBranchFilter] = useState("all");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  useOpenCreateModal(() => setIsCreateOpen(true));
  const [viewItem, setViewItem] = useState<any>(null);
  const [editItem, setEditItem] = useState<any>(null);
  const [itemsPerPage, setItemsPerPage] = useState(() => String(defaultPageSize(10)));
  const [currentPage, setCurrentPage] = useState(1);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { can, user, isModuleEnabled } = usePermissions();
  const isPilot = isTrinetraPilotUser(user?.email);
  // Branch is sourced from the HRMS module — only show/fetch it when the
  // tenant's plan actually includes HRMS, even for a pilot-flagged user.
  const canUseBranch = isPilot && isModuleEnabled("hrms");
  // Stored permission keys are "Items" + "Create"/"Edit"/"Delete" (PermissionContext.can compares exactly).
  const canCreate = can("Items", "Create");
  const canDelete = can("Items", "Delete");
  // Blocks a second submit while the first save is still in flight (double-click → one request).
  const createSavingRef = useRef(false);
  const editSavingRef = useRef(false);

  const { data: branchesRaw = [] } = useQuery<any[]>({
    queryKey: ["hrms-branches-list"],
    queryFn: () => hrmsbranchService.getAll().then((r) => r.data || []),
    enabled: canUseBranch,
    staleTime: 5 * 60 * 1000,
  });
  const branches: { _id: string; name: string }[] = branchesRaw;

  const isKiran = isProcurementTypesEnabled(user);
  const { data: purchaseCategories = [] } = useQuery<any[]>({
    queryKey: ["purchase-categories-items"],
    queryFn: () => procurementService.listCategories({ includeInactive: false }).then((r: any) => r.categories || []),
    enabled: isKiran,
  });

  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [bulkActionOpen, setBulkActionOpen] = useState(false);
  const [bulkState, setBulkState] = useState({ massDelete: false });
  const [isBulkLoading, setIsBulkLoading] = useState(false);

  const [createForm, setCreateForm] = useState<any>({
    name: "",
    long_description: "",
    quantity: "1",
    rate: "0",
    amount: "0",
    unit: "",
    group: "",
    tooth_no: "",
    batch: "",
    freight_percent: "",
    gst_percent: "",
    tax: "none",
    hsn_sac_code: "",
    cess_rate: "0",
    tax_inclusive: false,
    branch: "",
    custom_fields: {},
  });

  const [editForm, setEditForm] = useState<any>({
    name: "",
    long_description: "",
    quantity: "1",
    rate: "0",
    amount: "0",
    unit: "",
    group: "",
    tooth_no: "",
    batch: "",
    freight_percent: "",
    gst_percent: "",
    tax: "none",
    hsn_sac_code: "",
    cess_rate: "0",
    tax_inclusive: false,
    branch: "",
    custom_fields: {},
  });

  // Fetch Items — paginated server-side once a finite page size is chosen;
  // "All" keeps the legacy full fetch (also used by ItemSelect pickers
  // elsewhere), filtered client-side exactly as this page always has.
  interface ItemsPage { rows: any[]; total: number; pages: number }
  const { data: itemsResult, isLoading } = useQuery<ItemsPage>({
    queryKey: ["items", itemsPerPage, currentPage, debouncedSearch, branchFilter],
    queryFn: async () => {
      if (itemsPerPage === "All") {
        const response = await itemService.getAll();
        const rows: any[] = Array.isArray(response) ? response : response?.data || [];
        const q = debouncedSearch.toLowerCase();
        const rowsFiltered = rows.filter((i: any) => {
          const matchesSearch =
            !q ||
            (i.name || i.description || "").toLowerCase().includes(q) ||
            (i.long_description || "").toLowerCase().includes(q) ||
            (i.group || "").toLowerCase().includes(q) ||
            (i.hsn_sac_code || "").toLowerCase().includes(q) ||
            (typeof i.tax === "object" ? i.tax?.name : "")?.toLowerCase().includes(q) ||
            getItemBranchName(i).toLowerCase().includes(q);
          const matchesBranch = branchFilter === "all" || getItemBranchName(i) === branchFilter;
          return matchesSearch && matchesBranch;
        });
        return { rows: rowsFiltered, total: rowsFiltered.length, pages: 1 };
      }

      const res: any = await itemService.getAll({
        page: currentPage,
        limit: parseInt(itemsPerPage, 10),
        search: debouncedSearch || undefined,
        branch: branchFilter !== "all" ? branchFilter : undefined,
      });
      if (Array.isArray(res)) return { rows: [], total: 0, pages: 1 };
      return { rows: res?.data ?? [], total: res?.total ?? 0, pages: res?.pages ?? 1 };
    },
    placeholderData: keepPreviousData,
  });
  const items: any[] = itemsResult?.rows ?? [];

  // Fetch Taxes
  const { data: taxes = [] } = useQuery<any[]>({
    queryKey: ["taxes"],
    queryFn: async () => {
      const response = await financeService.getTaxes();
      return Array.isArray(response) ? response : response?.data || [];
    },
  });

  // Fetch Custom Fields for "items"
  const { data: customFieldsRaw = [] } = useQuery<any[]>({
    queryKey: ["custom-fields", "items"],
    queryFn: async () => {
      const response = await customFieldService.getAll("items");
      return Array.isArray(response) ? response : response?.data || [];
    },
  });

  const customFieldDefs = useMemo(() => {
    return (Array.isArray(customFieldsRaw) ? customFieldsRaw : []).filter((cf: any) => cf.active !== false);
  }, [customFieldsRaw]);

  const tableCustomFields = useMemo(() => {
    return customFieldDefs.filter((cf: any) => cf.show_on_table);
  }, [customFieldDefs]);

  // Create Mutation
  const createMutation = useMutation({
    mutationFn: (data: any) => itemService.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      toast({
        title: "Success",
        description: "Item created successfully.",
        className: "bg-emerald-600 text-white border-none",
      });
      setIsCreateOpen(false);
      setCreateForm({
        name: "",
        long_description: "",
        quantity: "1",
        rate: "0",
        amount: "0",
        unit: "",
        group: "",
        tooth_no: "",
        batch: "",
        freight_percent: "",
        gst_percent: "",
        tax: "none",
        hsn_sac_code: "",
        cess_rate: "0",
        tax_inclusive: false,
        branch: "",
        custom_fields: {},
      });
    },
    onError: (err: any) => {
      toast({
        title: "Error",
        description: err.response?.data?.message || err.message || "Failed to create item.",
        variant: "destructive",
      });
    },
  });

  // Update Mutation
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => itemService.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      toast({
        title: "Success",
        description: "Item updated successfully.",
        className: "bg-emerald-600 text-white border-none",
      });
      setEditItem(null);
    },
    onError: (err: any) => {
      toast({
        title: "Error",
        description: err.response?.data?.message || err.message || "Failed to update item.",
        variant: "destructive",
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: (rows: any[]) => itemService.import(rows),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      const body = data?.data ?? data ?? {};
      const count = body.count ?? 0;
      const skipped = body.skipped ?? 0;
      const rowErrors: any[] = Array.isArray(body.errors) ? body.errors : [];
      const errorText = rowErrors.slice(0, 3).map((e: any) => `Row ${e.row}: ${(e.reasons || []).join(", ")}`).join("; ");
      toast({
        title: count === 0 ? "No New Items" : "Import Successful",
        description: (body.message || (count === 0 ? "All items already exist." : `Imported ${count} item(s)${skipped ? `, skipped ${skipped} duplicate(s)` : ""}.`))
          + (errorText ? ` ${errorText}${rowErrors.length > 3 ? " …" : ""}` : ""),
        variant: count === 0 || rowErrors.length ? "destructive" : "default"
      });
    },
    onError: (err: any) => {
      const body = err?.response?.data || {};
      const rowErrors: any[] = Array.isArray(body.errors) ? body.errors : [];
      const errorText = rowErrors.slice(0, 3).map((e: any) => `Row ${e.row}: ${(e.reasons || []).join(", ")}`).join("; ");
      toast({ title: "Import Failed", description: [body.message || err.message, errorText].filter(Boolean).join(" "), variant: "destructive" });
    },
  });

  const getRowValue = (row: Record<string, any>, aliases: string[]) => {
    if (!row || typeof row !== "object") return "";
    const keys = Object.keys(row);
    for (const alias of aliases) {
      const cleanAlias = alias.trim().toLowerCase().replace(/[\s_]+/g, "");
      for (const k of keys) {
        const cleanK = k.trim().toLowerCase().replace(/[\s_]+/g, "");
        if (cleanK === cleanAlias) {
          const val = row[k];
          if (val !== undefined && val !== null && String(val).trim() !== "") {
            return String(val).trim();
          }
        }
      }
    }
    return "";
  };

  const handleImportData = (rows: Record<string, any>[]) => {
    const valid = rows.filter(r => {
      const name = getRowValue(r, ["item_name", "item name", "name", "item", "title", "product", "product_name", "description", "item_description"]);
      return name && name !== "-";
    });
    if (!valid.length) {
      toast({ title: "No valid rows", description: "Each row needs an 'Item Name', 'Name', or 'Description' column.", variant: "destructive" });
      return;
    }
    importMutation.mutate(valid as any);
  };

  // Delete Mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => itemService.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["items"] });
      toast({
        title: "Deleted",
        description: "Item deleted successfully from database.",
        className: "bg-emerald-600 text-white border-none",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Error",
        description: err.response?.data?.message || err.message || "Failed to delete item.",
        variant: "destructive",
      });
    },
  });

  const getItemBranchName = (i: any) => (typeof i.branch === "object" ? (i.branch?.name || "") : (i.branch || ""));

  const totalItemRows = itemsResult?.total ?? 0;
  const itemPageSize = itemsPerPage === "All" ? (totalItemRows || 1) : parseInt(itemsPerPage);
  const totalItemPages = itemsResult?.pages ?? 1;
  const safeItemPage = Math.min(currentPage, totalItemPages);
  const paginatedItems = items;
  const itemPageIds = paginatedItems.map((item: any) => item._id).filter(Boolean);
  const allItemPageSelected = itemPageIds.length > 0 && itemPageIds.every((id: string) => selectedItems.includes(id));

  // Export needs the full filtered set, not just the current page — fetched
  // on demand only when the user actually exports.
  const loadAllFilteredItems = async () => {
    const response = await itemService.getAll();
    const rows: any[] = Array.isArray(response) ? response : response?.data || [];
    const q = debouncedSearch.toLowerCase();
    return rows.filter((i: any) => {
      const matchesSearch =
        !q ||
        (i.name || i.description || "").toLowerCase().includes(q) ||
        (i.long_description || "").toLowerCase().includes(q) ||
        (i.group || "").toLowerCase().includes(q) ||
        (i.hsn_sac_code || "").toLowerCase().includes(q) ||
        (typeof i.tax === "object" ? i.tax?.name : "")?.toLowerCase().includes(q) ||
        getItemBranchName(i).toLowerCase().includes(q);
      const matchesBranch = branchFilter === "all" || getItemBranchName(i) === branchFilter;
      return matchesSearch && matchesBranch;
    });
  };

  const handleSelectAll = () => {
    setSelectedItems(prev =>
      allItemPageSelected ? prev.filter((id: string) => !itemPageIds.includes(id)) : [...new Set([...prev, ...itemPageIds])]
    );
  };

  const handleBulkAction = async () => {
    if (selectedItems.length === 0) {
      toast({ title: "Error", description: "No items selected." });
      return;
    }
    if (!bulkState.massDelete) {
      toast({ title: "Action Required", description: "Please select Mass Delete to proceed.", variant: "destructive" });
      return;
    }
    setIsBulkLoading(true);
    try {
      if (bulkState.massDelete) {
        const res: any = await itemService.bulkDelete(selectedItems);
        const deleted = res?.data?.count ?? res?.count ?? selectedItems.length;
        toast({
          title: "Success",
          description: `Deleted ${deleted} selected item(s).`,
          className: "bg-emerald-600 text-white border-none"
        });
      }
      queryClient.invalidateQueries({ queryKey: ["items"] });
      setSelectedItems([]);
      setBulkActionOpen(false);
      setBulkState({ massDelete: false });
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.response?.data?.message || err.message || "Failed to perform bulk action.",
        variant: "destructive"
      });
    } finally {
      setIsBulkLoading(false);
    }
  };

  // Auto-calculation handlers
  const handleCreateQuantityChange = (val: string) => {
    const qty = numOr(val, 1);
    const rate = numOr(createForm.rate, 0);
    setCreateForm((p: any) => ({ ...p, quantity: val, amount: String(qty * rate) }));
  };

  const handleCreateRateChange = (val: string) => {
    const qty = numOr(createForm.quantity, 1);
    const rate = numOr(val, 0);
    setCreateForm((p: any) => ({ ...p, rate: val, amount: String(qty * rate) }));
  };

  const handleEditQuantityChange = (val: string) => {
    const qty = numOr(val, 1);
    const rate = numOr(editForm.rate, 0);
    setEditForm((p: any) => ({ ...p, quantity: val, amount: String(qty * rate) }));
  };

  const handleEditRateChange = (val: string) => {
    const qty = numOr(editForm.quantity, 1);
    const rate = numOr(val, 0);
    setEditForm((p: any) => ({ ...p, rate: val, amount: String(qty * rate) }));
  };

  // Same payload for create and edit. Quantity 0 stays 0 (blank → 1); amount is
  // always quantity × rate; "No Tax" is sent as null.
  const buildPayload = (form: any) => {
    const quantity = numOr(form.quantity, 1);
    const rate = numOr(form.rate, 0);
    return {
      ...form,
      name: (form.name || "").trim(),
      quantity,
      rate,
      amount: quantity * rate,
      cess_rate: numOr(form.cess_rate, 0),
      // Blank = not set: the invoice row keeps its own default.
      freight_percent: form.freight_percent === "" || form.freight_percent == null ? null : Number(form.freight_percent),
      gst_percent: form.gst_percent === "" || form.gst_percent == null ? null : Number(form.gst_percent),
      tax: form.tax === "none" || !form.tax ? null : form.tax,
    };
  };

  const validateForm = (form: any) => {
    if (canUseBranch && (!form.branch || !form.branch.trim())) {
      toast({ title: "Required Field", description: "Branch is required.", variant: "destructive" });
      return false;
    }
    if (!form.name || !form.name.trim()) {
      toast({ title: "Required Field", description: "Item Name is required.", variant: "destructive" });
      return false;
    }
    const numberError = (label: string, v: any, max?: number) => {
      if (v === "" || v === null || v === undefined) return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return `${label} must be a number.`;
      if (n < 0) return `${label} cannot be negative.`;
      if (max !== undefined && n > max) return `${label} must be ${max} or less.`;
      return null;
    };
    const fieldError =
      (form.name.trim().length > 300 ? "Item Name must be 300 characters or less." : null) ||
      numberError("Quantity", form.quantity) ||
      numberError("Rate", form.rate) ||
      numberError("Cess Rate", form.cess_rate, 100) ||
      numberError("Freight %", form.freight_percent, 100) ||
      numberError("GST %", form.gst_percent, 100) ||
      ((form.tooth_no || "").length > 200 ? "Tooth No. must be 200 characters or less." : null) ||
      ((form.batch || "").length > 100 ? "Batch must be 100 characters or less." : null) ||
      (form.hsn_sac_code && !/^(\d{4}|\d{6}|\d{8})$/.test(String(form.hsn_sac_code).trim()) ? "HSN/SAC Code must be 4, 6 or 8 digits." : null) ||
      ((form.unit || "").length > 50 ? "Unit must be 50 characters or less." : null) ||
      ((form.group || "").length > 100 ? "Group must be 100 characters or less." : null) ||
      ((form.long_description || "").length > 5000 ? "Description must be 5000 characters or less." : null);
    if (fieldError) {
      toast({ title: "Invalid Field", description: fieldError, variant: "destructive" });
      return false;
    }

    for (const cf of customFieldDefs) {
      if (cf.required) {
        const val = form.custom_fields?.[cf._id] ?? form.custom_fields?.[cf.slug];
        if (val === undefined || val === null || String(val).trim() === "") {
          toast({ title: "Required Field", description: `${cf.name} is required.`, variant: "destructive" });
          return false;
        }
      }
    }
    return true;
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (createSavingRef.current || createMutation.isPending) return;
    if (!validateForm(createForm)) return;

    const payload = buildPayload(createForm);
    createSavingRef.current = true;
    createMutation.mutate(payload, { onSettled: () => { createSavingRef.current = false; } });
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editSavingRef.current || updateMutation.isPending) return;
    if (!validateForm(editForm)) return;

    const payload = buildPayload(editForm);
    editSavingRef.current = true;
    updateMutation.mutate({ id: editItem._id, data: payload }, { onSettled: () => { editSavingRef.current = false; } });
  };

  const openEdit = (item: any) => {
    setEditItem(item);
    setEditForm({
      name: item.name || item.description || "",
      long_description: item.long_description || "",
      quantity: String(item.quantity ?? 1),
      rate: String(item.rate ?? 0),
      amount: String(item.amount ?? ((item.quantity ?? 1) * (item.rate ?? 0))),
      unit: item.unit || "",
      group: item.group || "",
      tooth_no: item.tooth_no || "",
      batch: item.batch || "",
      freight_percent: item.freight_percent ?? "",
      gst_percent: item.gst_percent ?? "",
      tax: item.tax?._id || item.tax || "none",
      hsn_sac_code: item.hsn_sac_code || "",
      cess_rate: String(item.cess_rate ?? 0),
      tax_inclusive: item.tax_inclusive || false,
      branch: typeof item.branch === "object" ? (item.branch?.name || "") : (item.branch || ""),
      custom_fields: item.custom_fields || {},
    });
  };

  const renderCustomFieldInput = (field: any, formState: any, setFormState: React.Dispatch<React.SetStateAction<any>>) => {
    const val = formState.custom_fields?.[field._id] ?? formState.custom_fields?.[field.slug] ?? field.default_value ?? "";

    const handleChange = (newVal: any) => {
      setFormState((prev: any) => ({
        ...prev,
        custom_fields: {
          ...prev.custom_fields,
          [field._id]: newVal,
          [field.slug]: newVal,
        },
      }));
    };

    return (
      <div key={field._id} className="space-y-2">
        <Label className="text-xs font-bold text-slate-700">
          {field.name} {field.required && <span className="text-destructive">*</span>}
        </Label>
        {field.type === "textarea" ? (
          <Textarea
            value={val}
            onChange={(e) => handleChange(e.target.value)}
            className="rounded-xl min-h-[70px] border-slate-200 resize-none text-xs"
          />
        ) : field.type === "select" || field.type === "multiselect" ? (
          <Select value={val} onValueChange={handleChange}>
            <SelectTrigger className="rounded-xl h-11 border-slate-200 bg-white text-xs">
              <SelectValue placeholder={`Select ${field.name}`} />
            </SelectTrigger>
            <SelectContent className="rounded-xl border-slate-200 shadow-xl">
              {(field.options || "").split(",").map((opt: string) => {
                const trimmed = opt.trim();
                return (
                  <SelectItem key={trimmed} value={trimmed} className="text-xs">
                    {trimmed}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        ) : field.type === "checkbox" ? (
          <div className="flex items-center gap-2 pt-2">
            <Checkbox
              checked={val === true || val === "true"}
              onCheckedChange={(checked) => handleChange(!!checked)}
            />
            <span className="text-xs font-medium text-slate-600">Enable</span>
          </div>
        ) : field.type === "date_picker" || field.type === "date_picker_time" ? (
          <Input
            type={field.type === "date_picker_time" ? "datetime-local" : "date"}
            value={val}
            onChange={(e) => handleChange(e.target.value)}
            className="rounded-xl h-11 border-slate-200 text-xs"
          />
        ) : field.type === "colorpicker" ? (
          <Input
            type="color"
            value={val || "#000000"}
            onChange={(e) => handleChange(e.target.value)}
            className="rounded-xl h-11 w-20 border-slate-200 p-1 cursor-pointer"
          />
        ) : field.type === "number" ? (
          <Input
            type="number"
            value={val}
            onChange={(e) => handleChange(e.target.value)}
            className="rounded-xl h-11 border-slate-200 text-xs"
          />
        ) : (
          <Input
            type={field.type === "link" ? "url" : "text"}
            placeholder={field.type === "link" ? "https://" : ""}
            value={val}
            onChange={(e) => handleChange(e.target.value)}
            className="rounded-xl h-11 border-slate-200 text-xs"
          />
        )}
      </div>
    );
  };

  const exportColumns = useMemo(() => {
    const cols = [
      { header: "Name", key: (i: any) => i.name || i.description },
      { header: "Description", key: (i: any) => i.long_description || "-" },
      { header: "Item Group", key: (i: any) => i.group || "-" },
      { header: "HSN", key: (i: any) => i.hsn_sac_code || "-" },
      { header: "Tooth No.", key: (i: any) => i.tooth_no || "-" },
      { header: "Batch", key: (i: any) => i.batch || "-" },
      { header: "Qty", key: (i: any) => i.quantity ?? 1 },
      { header: "Unit", key: (i: any) => i.unit || "-" },
      { header: "Rate", key: "rate" },
      { header: "Sub Total", key: (i: any) => i.amount ?? ((i.quantity ?? 1) * (i.rate ?? 0)) },
      { header: "Freight %", key: (i: any) => i.freight_percent ?? "-" },
      { header: "GST %", key: (i: any) => itemGstPercent(i) },
      { header: "Tax", key: (i: any) => i.tax ? (typeof i.tax === "object" ? `${i.tax.name} (${i.tax.taxrate}%)` : "Active Tax") : "No Tax" },
    ];
    if (canUseBranch) {
      cols.push({ header: "Branch", key: (i: any) => (typeof i.branch === "object" ? (i.branch?.name || "-") : (i.branch || "-")) });
    }
    tableCustomFields.forEach((cf: any) => {
      cols.push({
        header: cf.name,
        key: (i: any) => i.custom_fields?.[cf.slug] ?? i.custom_fields?.[cf._id] ?? "-"
      });
    });
    return cols;
  }, [tableCustomFields, canUseBranch]);

  return (
    <DashboardLayout>
      <div className="p-6 space-y-8 animate-in fade-in duration-500">
        {/* Header Section */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-primary/10 rounded-2xl">
              <Layers className="h-6 w-6 text-primary" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">Items Library</h2>
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                Manage global products, inventory items, and services
              </p>
            </div>
          </div>

          {can("Items", "Create") && (
            <Dialog open={isCreateOpen} onOpenChange={(open) => {
              setIsCreateOpen(open);
              // discard unsaved values when closed without saving
              if (!open) setCreateForm({ name: "", long_description: "", quantity: "1", rate: "0", amount: "0", unit: "", group: "", tooth_no: "", batch: "", freight_percent: "", gst_percent: "", tax: "none", hsn_sac_code: "", cess_rate: "0", tax_inclusive: false, branch: "", custom_fields: {} });
            }}>
              <DialogTrigger asChild>
                <Button className="rounded-xl font-black gap-2 shadow-lg shadow-primary/20 px-6 h-11 uppercase text-xs tracking-widest">
                  <Plus className="h-4 w-4" />
                  New Item
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg rounded-3xl p-6 border-none shadow-2xl bg-white max-h-[90vh] overflow-y-auto">
                <DialogHeader className="border-b border-border/50 pb-4 mb-4">
                  <DialogTitle className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                    <Plus className="h-5 w-5 shrink-0 text-primary" />
                    Create New Item
                  </DialogTitle>
                </DialogHeader>
                <form onSubmit={handleCreateSubmit} className="space-y-4 pt-2">
                  {canUseBranch && (
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Branch <span className="text-destructive">*</span></Label>
                      <Select
                        value={createForm.branch || "none"}
                        onValueChange={(v) => setCreateForm((p: any) => ({ ...p, branch: v === "none" ? "" : v }))}
                      >
                        <SelectTrigger className="rounded-xl h-11 border-slate-200 bg-white">
                          <SelectValue placeholder="Select Branch" />
                        </SelectTrigger>
                        <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                          <SelectItem value="none">Select Branch</SelectItem>
                          {branches.map((b) => (
                            <SelectItem key={b._id} value={b.name}>{b.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label className="text-xs font-bold text-slate-700">Name <span className="text-destructive">*</span></Label>
                    <Input
                      placeholder="e.g. Graphic Design Services"
                      value={createForm.name}
                      onChange={(e) => setCreateForm((p: any) => ({ ...p, name: e.target.value }))}
                      className="rounded-xl h-11 border-slate-200"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold text-slate-700">Description</Label>
                    <Textarea
                      placeholder="Detailed item description for invoices and proposals..."
                      value={createForm.long_description}
                      onChange={(e) => setCreateForm((p: any) => ({ ...p, long_description: e.target.value }))}
                      className="rounded-xl min-h-[80px] border-slate-200 resize-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Quantity</Label>
                      <Input
                        type="number"
                        placeholder="1"
                        min={0}
                    step="any"
                    value={createForm.quantity}
                        onChange={(e) => handleCreateQuantityChange(e.target.value)}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Rate ({symbol})</Label>
                      <Input
                        type="number"
                        placeholder="0.00"
                        min={0}
                    step="any"
                    value={createForm.rate}
                        onChange={(e) => handleCreateRateChange(e.target.value)}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Amount ({symbol})</Label>
                      <Input
                        type="number"
                        placeholder="0.00"
                        value={createForm.amount}
                    readOnly
                    tabIndex={-1}
                    title="Amount = Quantity × Rate"
                                                className="rounded-xl h-11 border-slate-200 font-bold text-slate-900 bg-slate-50 cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Unit</Label>
                      <Input
                        placeholder="e.g. hr, qty, month"
                        value={createForm.unit}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, unit: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                  </div>
                  {isKiran && (
                    <div className="p-3 bg-slate-50/90 rounded-2xl border border-slate-200/90 space-y-3">
                      <div className="text-[11px] font-black uppercase tracking-wider text-primary flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5" /> Procurement & Category Hierarchy
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-slate-700">Procurement Type</Label>
                          <Select
                            value={createForm.procurementType || "none"}
                            onValueChange={(val) => {
                              const pt = val === "none" ? "" : val;
                              setCreateForm((p: any) => ({ ...p, procurementType: pt, categoryId: "", subcategoryId: "" }));
                            }}
                          >
                            <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                              <SelectValue placeholder="Select type..." />
                            </SelectTrigger>
                            <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                              <SelectItem value="none">None</SelectItem>
                              <SelectItem value="READY">Ready to Use</SelectItem>
                              <SelectItem value="JOBWORK">Job Work</SelectItem>
                              <SelectItem value="MANUFACTURE">Manufacturing</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-slate-700">Category</Label>
                          <Select
                            value={createForm.categoryId || "none"}
                            onValueChange={(val) => {
                              const cId = val === "none" ? "" : val;
                              const selectedCat = purchaseCategories.find((c: any) => c._id === cId);
                              setCreateForm((p: any) => ({
                                ...p,
                                categoryId: cId,
                                subcategoryId: "",
                                group: selectedCat ? selectedCat.name : p.group,
                              }));
                            }}
                          >
                            <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                              <SelectValue placeholder="Select category..." />
                            </SelectTrigger>
                            <SelectContent className="rounded-xl border-slate-200 shadow-xl max-h-56">
                              <SelectItem value="none">None</SelectItem>
                              {purchaseCategories
                                .filter((c: any) => !createForm.procurementType || c.procurementType === createForm.procurementType)
                                .filter((c: any) => c.level <= 2 || !c.parentId)
                                .map((c: any) => (
                                  <SelectItem key={c._id} value={c._id}>
                                    {c.name} ({c.code})
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs font-bold text-slate-700">Subcategory</Label>
                          <Select
                            value={createForm.subcategoryId || "none"}
                            onValueChange={(val) => setCreateForm((p: any) => ({ ...p, subcategoryId: val === "none" ? "" : val }))}
                            disabled={!createForm.categoryId}
                          >
                            <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                              <SelectValue placeholder="Select subcategory..." />
                            </SelectTrigger>
                            <SelectContent className="rounded-xl border-slate-200 shadow-xl max-h-56">
                              <SelectItem value="none">None</SelectItem>
                              {purchaseCategories
                                .filter((c: any) => c.parentId === createForm.categoryId || (c.path && c.path.includes(createForm.categoryId)))
                                .map((c: any) => (
                                  <SelectItem key={c._id} value={c._id}>
                                    {c.name} ({c.code})
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Group / Category</Label>
                      <Input
                        placeholder="e.g. Services, Hosting"
                        value={createForm.group}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, group: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Tax Class</Label>
                      <Select value={createForm.tax} onValueChange={(v) => setCreateForm((p: any) => ({ ...p, tax: v }))}>
                        <SelectTrigger className="rounded-xl h-11 border-slate-200 bg-white">
                          <SelectValue placeholder="No Tax" />
                        </SelectTrigger>
                        <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                          <SelectItem value="none">No Tax</SelectItem>
                          {taxes.map((t: any) => (
                            <SelectItem key={t._id} value={t._id}>
                              {t.name} ({t.taxrate}%)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">HSN/SAC Code</Label>
                      <Input
                        placeholder="e.g. 998314"
                        value={createForm.hsn_sac_code}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, hsn_sac_code: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Cess Rate (%)</Label>
                      <Input
                        type="number"
                        placeholder="0"
                        min={0}
                    max={100}
                    step="any"
                    value={createForm.cess_rate}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, cess_rate: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                  </div>
                  {/* Copied into the invoice row when this item is picked. */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Tooth No.</Label>
                      <Input
                        placeholder="e.g. 11-16, 21"
                        value={createForm.tooth_no}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, tooth_no: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Batch</Label>
                      <Input
                        placeholder="e.g. B-01"
                        value={createForm.batch}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, batch: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">Freight %</Label>
                      <Input
                        type="number"
                        placeholder="Invoice default (1)"
                        min={0}
                        max={100}
                        step="any"
                        value={createForm.freight_percent}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, freight_percent: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs font-bold text-slate-700">GST %</Label>
                      <Input
                        type="number"
                        placeholder="From Tax Class"
                        min={0}
                        max={100}
                        step="any"
                        value={createForm.gst_percent}
                        onChange={(e) => setCreateForm((p: any) => ({ ...p, gst_percent: e.target.value }))}
                        className="rounded-xl h-11 border-slate-200"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="create-tax-inclusive"
                      checked={createForm.tax_inclusive}
                      onCheckedChange={(v) => setCreateForm((p: any) => ({ ...p, tax_inclusive: !!v }))}
                    />
                    <Label htmlFor="create-tax-inclusive" className="text-xs font-bold text-slate-700 cursor-pointer">
                      Rate is tax-inclusive
                    </Label>
                  </div>

                  {/* Render Custom Fields */}
                  {customFieldDefs.length > 0 && (
                    <div className="border-t border-border/50 pt-4 space-y-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Custom Fields</p>
                      {customFieldDefs.map((cf: any) => renderCustomFieldInput(cf, createForm, setCreateForm))}
                    </div>
                  )}

                  <Button type="submit" className="w-full h-11 rounded-xl font-bold mt-4" disabled={createMutation.isPending}>
                    {createMutation.isPending ? "Creating..." : "Create Item"}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </div>

        {/* Table Controls */}
        <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-muted/10 p-4 rounded-2xl border border-border/50">
          <div className="flex flex-wrap items-center gap-3">
            <Select value={itemsPerPage} onValueChange={(v) => { setItemsPerPage(v); setCurrentPage(1); }}>
              <SelectTrigger className="h-9 sm:h-11 w-[80px] bg-background border border-border/60 shadow-sm rounded-xl text-xs font-bold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["10", "25", "50", "100", "All"].map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canDelete && (
            <Dialog open={bulkActionOpen} onOpenChange={(open) => {
              if (open && selectedItems.length === 0) {
                toast({ title: "Error", description: "Please select at least one item first."});
                return;
              }
              setBulkState({ massDelete: false }); // clear unsaved bulk choices on open/close
              setBulkActionOpen(open);
            }}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 px-3 sm:h-11 sm:px-6 rounded-xl gap-2 font-black uppercase text-[10px] tracking-widest bg-card border-border/60 hover:bg-primary/5 hover:border-primary/40 hover:text-primary transition-all">
                  <Zap className="h-3.5 w-3.5 text-primary" />
                  <span className="hidden sm:inline">Bulk Actions</span>
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md bg-white">
                <DialogHeader>
                  <DialogTitle className="text-lg font-bold">Bulk Actions</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="mass_delete"
                      className="border-red-200 data-[state=checked]:bg-red-500 data-[state=checked]:border-red-500"
                      checked={bulkState.massDelete}
                      onCheckedChange={(checked) => setBulkState({...bulkState, massDelete: checked as boolean})}
                    />
                    <Label htmlFor="mass_delete" className="text-sm font-semibold text-red-600">Mass Delete</Label>
                  </div>
                </div>
                <DialogFooter className="gap-2 sm:gap-0">
                  <Button variant="ghost" onClick={() => setBulkActionOpen(false)} className="font-bold uppercase tracking-widest text-[10px]">Close</Button>
                  <Button onClick={handleBulkAction} disabled={isBulkLoading} className="font-bold uppercase tracking-widest text-[10px]">
                    {isBulkLoading ? "Processing..." : "Confirm"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            )}
            <ExportButton
              data={loadAllFilteredItems}
              filename="items"
              columns={exportColumns}
            />
            {canCreate && (
            <ImportDialog
              title="Import Items"
              columns={ITEM_IMPORT_COLUMNS}
              onData={handleImportData}
              loading={importMutation.isPending}
              triggerLabel="Import"
              templateFilename="items_sample_import.xlsx"
              sheetName="Items"
              mappingNote="Your Excel columns (Item Name, Group, Description, Quantity, Rate, Amount, Unit, Tax, HSN/SAC, Branch) will be automatically detected and mapped to items."
            />
            )}
            {canUseBranch && (
              <Select value={branchFilter} onValueChange={(v) => { setBranchFilter(v); setCurrentPage(1); }}>
                <SelectTrigger className="h-9 sm:h-11 w-[180px] bg-background border border-border/60 shadow-sm rounded-xl text-xs font-bold">
                  <SelectValue placeholder="All Branches" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Branches</SelectItem>
                  {branches.map((b: any) => (
                    <SelectItem key={b._id || b.id} value={b.name}>{b.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {(search.trim() || branchFilter !== "all") && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setSearch(""); setBranchFilter("all"); setCurrentPage(1); }}
                className="h-9 sm:h-11 text-xs text-muted-foreground hover:text-foreground font-semibold"
              >
                Clear Filters
              </Button>
            )}
          </div>
          <div className="relative w-full md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Search items or branch..."
              className="pl-9 h-9 sm:h-11 bg-background border border-border/60 shadow-sm rounded-xl text-xs"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
            />
          </div>
        </div>

        {/* Items Data Grid */}
        <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">
                      <input
                        type="checkbox"
                        className="rounded border-border"
                        checked={allItemPageSelected}
                        onChange={handleSelectAll}
                      />
                    </TableHead>
                    {/* Same columns, in the same order, as the invoice items table. */}
                    <TableHead>Item</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Item Group</TableHead>
                    <TableHead>HSN</TableHead>
                    <TableHead>Tooth No.</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Unit</TableHead>
                    <TableHead>Rate</TableHead>
                    <TableHead>Sub Total</TableHead>
                    <TableHead>Freight %</TableHead>
                    <TableHead>GST %</TableHead>
                    <TableHead>Tax</TableHead>
                    {canUseBranch && <TableHead>Branch</TableHead>}
                    {tableCustomFields.map((cf: any) => (
                      <TableHead key={cf._id}>
                        {cf.name}
                      </TableHead>
                    ))}
                    <TableHead className="sticky right-0 bg-muted/90 backdrop-blur-sm z-10 text-right shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.06)] border-l border-border/40">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <SkeletonTableRows rows={6} colSpan={15 + (canUseBranch ? 1 : 0) + tableCustomFields.length} />
                  ) : paginatedItems.length === 0 ? (
                    <TableEmpty colSpan={15 + (canUseBranch ? 1 : 0) + tableCustomFields.length}>
                        No database items found. Use "New Item" to populate the list.
                      </TableEmpty>
                  ) : (
                    paginatedItems
                      .map((item: any) => (
                      <TableRow key={item._id} className={`${selectedItems.includes(item._id) ? 'bg-primary/5' : ''}`}>
                        <TableCell>
                          <input
                            type="checkbox"
                            className="rounded border-border"
                            checked={selectedItems.includes(item._id)}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedItems(prev => [...prev, item._id]);
                              else setSelectedItems(prev => prev.filter(id => id !== item._id));
                            }}
                          />
                        </TableCell>
                        <TableCell className="font-medium">
                          {item.name || item.description}
                        </TableCell>
                        <TableCell className="text-muted-foreground max-w-xs truncate">{item.long_description || "-"}</TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1 items-start">
                            {item.procurementType && (
                              <Badge className={
                                item.procurementType === "READY"
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold"
                                  : item.procurementType === "JOBWORK"
                                  ? "bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-bold"
                                  : "bg-blue-50 text-blue-700 border border-blue-200 text-[9px] font-bold"
                              }>
                                {item.procurementType === "READY" ? "Ready" : item.procurementType === "JOBWORK" ? "Job Work" : "Manufacture"}
                              </Badge>
                            )}
                            {item.categoryId?.name || item.group ? (
                              <Badge variant="outline" className="bg-slate-50 text-slate-700 border-slate-200 font-bold text-[9px] px-2 py-0.5">
                                {item.categoryId?.name || item.group}
                                {item.subcategoryId?.name ? ` / ${item.subcategoryId.name}` : ""}
                              </Badge>
                            ) : (
                              <span className="text-slate-400 font-medium">-</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{item.hsn_sac_code || "-"}</TableCell>
                        <TableCell className="whitespace-nowrap">{item.tooth_no || "-"}</TableCell>
                        <TableCell>{item.batch || "-"}</TableCell>
                        <TableCell className="font-semibold">{item.quantity ?? 1}</TableCell>
                        <TableCell>{item.unit || "-"}</TableCell>
                        <TableCell className="font-semibold whitespace-nowrap">
                          {symbol}{(item.rate || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {symbol}{(item.amount ?? ((item.quantity ?? 1) * (item.rate ?? 0))).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell>{item.freight_percent ?? "-"}{item.freight_percent != null ? "%" : ""}</TableCell>
                        <TableCell>{itemGstPercent(item)}%</TableCell>
                        <TableCell>
                          {item.tax ? (
                            <Badge className="bg-emerald-500/10 text-emerald-700 border-none font-black text-[10px] whitespace-nowrap">
                              {typeof item.tax === "object" ? item.tax.name : "Active Tax"} (
                              {typeof item.tax === "object" ? item.tax.taxrate : item.rate_tax || 0}%)
                            </Badge>
                          ) : (
                            <span className="text-slate-400 font-medium">No Tax</span>
                          )}
                        </TableCell>
                        {canUseBranch && (
                          <TableCell className="text-muted-foreground whitespace-nowrap">
                            {typeof item.branch === "object" ? (item.branch?.name || "-") : (item.branch || "-")}
                          </TableCell>
                        )}
                        {tableCustomFields.map((cf: any) => {
                          const val = item.custom_fields?.[cf.slug] ?? item.custom_fields?.[cf._id] ?? "-";
                          return (
                            <TableCell key={cf._id}>
                              {typeof val === "boolean" ? (val ? "Yes" : "No") : String(val || "-")}
                            </TableCell>
                          );
                        })}
                        <TableCell className="sticky right-0 bg-card/95 backdrop-blur-sm z-10 text-right shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.06)] border-l border-border/40">
                          <TableActions
                            onView={() => setViewItem(item)}
                            onEdit={can("Items", "Edit") ? () => openEdit(item) : undefined}
                            onDelete={can("Items", "Delete") ? () => deleteMutation.mutate(item._id) : undefined}
                          />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
          {/* Pagination Footer */}
          <TablePagination
            page={safeItemPage}
            pageSize={itemPageSize}
            total={totalItemRows}
            onPageChange={(p) => setCurrentPage(Math.min(Math.max(1, p), totalItemPages))}
          />
        </TableContainer>
      </div>

            {/* View Item Details Modal */}
      <Dialog open={!!viewItem} onOpenChange={() => setViewItem(null)}>
        <DialogContent className="max-w-2xl rounded-3xl p-0 border border-border/50 shadow-2xl bg-card overflow-hidden">
          {/* Header */}
          <div className="p-6 bg-muted/30 border-b border-border/50 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                <Package className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold tracking-tight">Item Details</DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">Specifications, pricing structure & inventory data</p>
              </div>
            </div>
          </div>

          {viewItem && (
            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {/* Product Hero Banner */}
              <div className="p-4 rounded-2xl bg-muted/40 border border-border/50">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Item Name</span>
                  {viewItem.procurementType && (
                    <Badge className={
                      viewItem.procurementType === "READY"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 font-bold text-[10px]"
                        : viewItem.procurementType === "JOBWORK"
                        ? "bg-amber-50 text-amber-700 border-amber-200 font-bold text-[10px]"
                        : "bg-blue-50 text-blue-700 border-blue-200 font-bold text-[10px]"
                    }>
                      {viewItem.procurementType === "READY" ? "Ready to Use" : viewItem.procurementType === "JOBWORK" ? "Job Work" : "Manufacturing"}
                    </Badge>
                  )}
                </div>
                <h3 className="text-base sm:text-lg font-bold text-foreground tracking-tight leading-snug">
                  {viewItem.name || viewItem.description}
                </h3>
              </div>

              {/* Financial Metrics 3-Card Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl border border-border/50 bg-background/50 shadow-xs">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Quantity</p>
                  <p className="text-base font-black text-foreground">
                    {viewItem.quantity ?? 1} <span className="text-xs font-semibold text-muted-foreground">{viewItem.unit || "Nos"}</span>
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl border border-border/50 bg-background/50 shadow-xs">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">Unit Rate</p>
                  <p className="text-base font-black text-foreground">
                    {symbol}{(viewItem.rate || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 shadow-xs">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">Total Amount</p>
                  <p className="text-base font-black text-emerald-600 dark:text-emerald-400">
                    {symbol}{(viewItem.amount ?? ((viewItem.quantity ?? 1) * (viewItem.rate ?? 0))).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </p>
                </div>
              </div>

              {/* Key Attributes & Tax Grid */}
              <div className="p-4 rounded-2xl border border-border/50 bg-muted/20 space-y-3">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">Specifications & Tax Information</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-3.5 gap-x-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Group / Category</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.categoryId?.name || viewItem.group || "General"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Unit</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.unit || "item"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Tax Class</p>
                    <div className="mt-0.5">
                      {viewItem.tax ? (
                        <Badge className="bg-emerald-500/10 text-emerald-700 border-none font-bold text-[10px]">
                          {typeof viewItem.tax === "object" ? viewItem.tax.name : "Active Tax"} ({typeof viewItem.tax === "object" ? viewItem.tax.taxrate : 0}%)
                        </Badge>
                      ) : (
                        <span className="text-xs font-medium text-muted-foreground">No Tax (0%)</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">HSN / SAC Code</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.hsn_sac_code || "-"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Cess Rate</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.cess_rate || 0}%</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Tooth No.</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.tooth_no || "-"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Batch</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">{viewItem.batch || "-"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Freight % / GST %</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5">
                      {viewItem.freight_percent != null ? `${viewItem.freight_percent}%` : "-"} / {itemGstPercent(viewItem)}%
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Pricing Mode</p>
                    <div className="mt-0.5">
                      <Badge variant="outline" className="text-[10px] font-semibold">
                        {viewItem.tax_inclusive ? "Tax-inclusive" : "Tax-exclusive"}
                      </Badge>
                    </div>
                  </div>
                  {viewItem.branch && (
                    <div className="col-span-2 sm:col-span-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assigned Branch</p>
                      <p className="text-xs font-semibold text-foreground mt-0.5">
                        {typeof viewItem.branch === "object" ? (viewItem.branch?.name || "-") : viewItem.branch}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Description */}
              {viewItem.long_description && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Detailed Description</p>
                  <p className="text-xs text-foreground/80 bg-muted/30 border border-border/50 rounded-xl p-3.5 leading-relaxed whitespace-pre-line">
                    {viewItem.long_description}
                  </p>
                </div>
              )}

              {/* Custom Fields */}
              {customFieldDefs.length > 0 && viewItem.custom_fields && (
                <div className="border-t border-border/50 pt-3 space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Custom Fields</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {customFieldDefs.map((cf: any) => {
                      const val = viewItem.custom_fields?.[cf.slug] ?? viewItem.custom_fields?.[cf._id];
                      if (val === undefined || val === null || val === "") return null;
                      return (
                        <div key={cf._id} className="p-2.5 rounded-xl bg-muted/20 border border-border/40">
                          <p className="text-[10px] font-bold text-muted-foreground">{cf.name}</p>
                          <p className="text-xs font-semibold text-foreground mt-0.5">
                            {typeof val === "boolean" ? (val ? "Yes" : "No") : String(val)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          
        </DialogContent>
      </Dialog>

      {/* Edit Item Details */}
      <Dialog open={!!editItem} onOpenChange={() => setEditItem(null)}>
        <DialogContent className="max-w-lg rounded-3xl p-6 border-none shadow-2xl bg-white max-h-[90vh] overflow-y-auto">
          <DialogHeader className="border-b border-border/50 pb-4 mb-4">
            <DialogTitle className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Edit className="h-5 w-5 shrink-0 text-primary" />
              Edit Item Settings
            </DialogTitle>
          </DialogHeader>
          {editItem && (
            <form onSubmit={handleEditSubmit} className="space-y-4 pt-2">
              {canUseBranch && (
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Branch <span className="text-destructive">*</span></Label>
                  <Select
                    value={editForm.branch || "none"}
                    onValueChange={(v) => setEditForm((p: any) => ({ ...p, branch: v === "none" ? "" : v }))}
                  >
                    <SelectTrigger className="rounded-xl h-11 border-slate-200 bg-white">
                      <SelectValue placeholder="Select Branch" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                      <SelectItem value="none">Select Branch</SelectItem>
                      {branches.map((b) => (
                        <SelectItem key={b._id} value={b.name}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-slate-700">Name <span className="text-destructive">*</span></Label>
                <Input
                  placeholder="Item Name"
                  value={editForm.name}
                  onChange={(e) => setEditForm((p: any) => ({ ...p, name: e.target.value }))}
                  className="rounded-xl h-11 border-slate-200"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs font-bold text-slate-700">Description</Label>
                <Textarea
                  placeholder="Detailed description..."
                  value={editForm.long_description}
                  onChange={(e) => setEditForm((p: any) => ({ ...p, long_description: e.target.value }))}
                  className="rounded-xl min-h-[80px] border-slate-200 resize-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Quantity</Label>
                  <Input
                    type="number"
                    placeholder="1"
                    min={0}
                    step="any"
                    value={editForm.quantity}
                    onChange={(e) => handleEditQuantityChange(e.target.value)}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Rate ({symbol})</Label>
                  <Input
                    type="number"
                    placeholder="0.00"
                    min={0}
                    step="any"
                    value={editForm.rate}
                    onChange={(e) => handleEditRateChange(e.target.value)}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Amount ({symbol})</Label>
                  <Input
                    type="number"
                    placeholder="0.00"
                    value={editForm.amount}
                    readOnly
                    tabIndex={-1}
                    title="Amount = Quantity × Rate"
                                        className="rounded-xl h-11 border-slate-200 font-bold text-slate-900 bg-slate-50 cursor-not-allowed"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Unit</Label>
                  <Input
                    placeholder="e.g. hr, qty"
                    value={editForm.unit}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, unit: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
              </div>
                {isKiran && (
                  <div className="p-3 bg-slate-50/90 rounded-2xl border border-slate-200/90 space-y-3">
                    <div className="text-[11px] font-black uppercase tracking-wider text-primary flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5" /> Procurement & Category Hierarchy
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold text-slate-700">Procurement Type</Label>
                        <Select
                          value={editForm.procurementType || "none"}
                          onValueChange={(val) => {
                            const pt = val === "none" ? "" : val;
                            setEditForm((p: any) => ({ ...p, procurementType: pt, categoryId: "", subcategoryId: "" }));
                          }}
                        >
                          <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                            <SelectValue placeholder="Select type..." />
                          </SelectTrigger>
                          <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                            <SelectItem value="none">None</SelectItem>
                            <SelectItem value="READY">Ready to Use</SelectItem>
                            <SelectItem value="JOBWORK">Job Work</SelectItem>
                            <SelectItem value="MANUFACTURE">Manufacturing</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold text-slate-700">Category</Label>
                        <Select
                          value={editForm.categoryId || "none"}
                          onValueChange={(val) => {
                            const cId = val === "none" ? "" : val;
                            const selectedCat = purchaseCategories.find((c: any) => c._id === cId);
                            setEditForm((p: any) => ({
                              ...p,
                              categoryId: cId,
                              subcategoryId: "",
                              group: selectedCat ? selectedCat.name : p.group,
                            }));
                          }}
                        >
                          <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                            <SelectValue placeholder="Select category..." />
                          </SelectTrigger>
                          <SelectContent className="rounded-xl border-slate-200 shadow-xl max-h-56">
                            <SelectItem value="none">None</SelectItem>
                            {purchaseCategories
                              .filter((c: any) => !editForm.procurementType || c.procurementType === editForm.procurementType)
                              .filter((c: any) => c.level <= 2 || !c.parentId)
                              .map((c: any) => (
                                <SelectItem key={c._id} value={c._id}>
                                  {c.name} ({c.code})
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs font-bold text-slate-700">Subcategory</Label>
                        <Select
                          value={editForm.subcategoryId || "none"}
                          onValueChange={(val) => setEditForm((p: any) => ({ ...p, subcategoryId: val === "none" ? "" : val }))}
                          disabled={!editForm.categoryId}
                        >
                          <SelectTrigger className="rounded-xl h-10 border-slate-200 bg-white text-xs">
                            <SelectValue placeholder="Select subcategory..." />
                          </SelectTrigger>
                          <SelectContent className="rounded-xl border-slate-200 shadow-xl max-h-56">
                            <SelectItem value="none">None</SelectItem>
                            {purchaseCategories
                              .filter((c: any) => c.parentId === editForm.categoryId || (c.path && c.path.includes(editForm.categoryId)))
                              .map((c: any) => (
                                <SelectItem key={c._id} value={c._id}>
                                  {c.name} ({c.code})
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>
                )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Group / Category</Label>
                  <Input
                    placeholder="e.g. Services"
                    value={editForm.group}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, group: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Tax Class</Label>
                  <Select value={editForm.tax} onValueChange={(v) => setEditForm((p: any) => ({ ...p, tax: v }))}>
                    <SelectTrigger className="rounded-xl h-11 border-slate-200 bg-white">
                      <SelectValue placeholder="No Tax" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-slate-200 shadow-xl">
                      <SelectItem value="none">No Tax</SelectItem>
                      {taxes.map((t: any) => (
                        <SelectItem key={t._id} value={t._id}>
                          {t.name} ({t.taxrate}%)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">HSN/SAC Code</Label>
                  <Input
                    placeholder="e.g. 998314"
                    value={editForm.hsn_sac_code}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, hsn_sac_code: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Cess Rate (%)</Label>
                  <Input
                    type="number"
                    placeholder="0"
                    min={0}
                    max={100}
                    step="any"
                    value={editForm.cess_rate}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, cess_rate: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
              </div>
              {/* Copied into the invoice row when this item is picked. */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Tooth No.</Label>
                  <Input
                    placeholder="e.g. 11-16, 21"
                    value={editForm.tooth_no}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, tooth_no: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Batch</Label>
                  <Input
                    placeholder="e.g. B-01"
                    value={editForm.batch}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, batch: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">Freight %</Label>
                  <Input
                    type="number"
                    placeholder="Invoice default (1)"
                    min={0}
                    max={100}
                    step="any"
                    value={editForm.freight_percent}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, freight_percent: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold text-slate-700">GST %</Label>
                  <Input
                    type="number"
                    placeholder="From Tax Class"
                    min={0}
                    max={100}
                    step="any"
                    value={editForm.gst_percent}
                    onChange={(e) => setEditForm((p: any) => ({ ...p, gst_percent: e.target.value }))}
                    className="rounded-xl h-11 border-slate-200"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="edit-tax-inclusive"
                  checked={editForm.tax_inclusive}
                  onCheckedChange={(v) => setEditForm((p: any) => ({ ...p, tax_inclusive: !!v }))}
                />
                <Label htmlFor="edit-tax-inclusive" className="text-xs font-bold text-slate-700 cursor-pointer">
                  Rate is tax-inclusive
                </Label>
              </div>

              {/* Custom Fields in Edit */}
              {customFieldDefs.length > 0 && (
                <div className="border-t border-border/50 pt-4 space-y-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Custom Fields</p>
                  {customFieldDefs.map((cf: any) => renderCustomFieldInput(cf, editForm, setEditForm))}
                </div>
              )}

              <Button type="submit" className="w-full h-11 rounded-xl font-bold mt-4" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default Items;
