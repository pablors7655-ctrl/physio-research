'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { SearchFilters, StudyTypeFilter } from '@/lib/types';
import { Filter, LockOpen, RotateCcw } from 'lucide-react';

interface SearchFiltersBarProps {
  filters: SearchFilters;
  onChange: (next: SearchFilters) => void;
  disabled?: boolean;
}

const STUDY_TYPE_OPTIONS: Array<{ value: StudyTypeFilter; label: string }> = [
  { value: 'systematic_review', label: 'Revisión sistemática' },
  { value: 'clinical_trial', label: 'Ensayo clínico' },
  { value: 'guideline', label: 'Guía clínica' },
];

type YearPreset = 'any' | '5y' | '10y' | 'custom';

const YEAR_PRESET_LABELS: Record<YearPreset, string> = {
  any: 'Cualquier año',
  '5y': 'Últimos 5 años',
  '10y': 'Últimos 10 años',
  custom: 'Rango personalizado',
};

export function SearchFiltersBar({
  filters,
  onChange,
  disabled = false,
}: SearchFiltersBarProps) {
  const [yearPreset, setYearPreset] = useState<YearPreset>('any');
  const [customFromDraft, setCustomFromDraft] = useState<string>(
    filters.yearFrom ? String(filters.yearFrom) : ''
  );
  const [customToDraft, setCustomToDraft] = useState<string>(
    filters.yearTo ? String(filters.yearTo) : ''
  );

  const commitCustomYears = (fromText: string, toText: string) => {
    const parseValidYear = (raw: string): number | undefined => {
      const trimmed = raw.trim();
      if (!trimmed) return undefined;
      if (!/^\d{4}$/.test(trimmed)) return undefined;
      const num = Number(trimmed);
      return num >= 1950 && num <= 2100 ? num : undefined;
    };

    const nextFrom = parseValidYear(fromText);
    const nextTo = parseValidYear(toText);
    if (
      nextFrom !== filters.yearFrom ||
      nextTo !== filters.yearTo
    ) {
      onChange({ ...filters, yearFrom: nextFrom, yearTo: nextTo });
    }
  };

  const toggleStudyType = (type: StudyTypeFilter) => {
    const exists = filters.studyTypes.includes(type);
    const nextTypes = exists
      ? filters.studyTypes.filter((t) => t !== type)
      : [...filters.studyTypes, type];
    onChange({ ...filters, studyTypes: nextTypes });
  };

  const handlePresetChange = (value: string | null) => {
    const currentYear = new Date().getFullYear();
    if (!value || value === 'any') {
      setYearPreset('any');
      onChange({ ...filters, yearFrom: undefined, yearTo: undefined });
      return;
    }
    if (value === '5y') {
      setYearPreset('5y');
      onChange({
        ...filters,
        yearFrom: currentYear - 5,
        yearTo: currentYear,
      });
      return;
    }
    if (value === '10y') {
      setYearPreset('10y');
      onChange({
        ...filters,
        yearFrom: currentYear - 10,
        yearTo: currentYear,
      });
      return;
    }
    if (value === 'custom') {
      const fromYear = filters.yearFrom ?? currentYear - 5;
      const toYear = filters.yearTo ?? currentYear;
      setYearPreset('custom');
      setCustomFromDraft(String(fromYear));
      setCustomToDraft(String(toYear));
      onChange({
        ...filters,
        yearFrom: fromYear,
        yearTo: toYear,
      });
    }
  };

  const hasActiveFilters =
    filters.studyTypes.length > 0 ||
    filters.yearFrom !== undefined ||
    filters.yearTo !== undefined ||
    filters.openAccessOnly;

  const resetFilters = () => {
    setYearPreset('any');
    setCustomFromDraft('');
    setCustomToDraft('');
    onChange({
      studyTypes: [],
      yearFrom: undefined,
      yearTo: undefined,
      openAccessOnly: false,
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Tipos de estudio */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <Filter className="size-3.5 text-teal-700" />
            Tipo de estudio:
          </span>
          {STUDY_TYPE_OPTIONS.map((option) => {
            const active = filters.studyTypes.includes(option.value);
            return (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                disabled={disabled}
                onClick={() => toggleStudyType(option.value)}
                className={
                  active
                    ? 'bg-teal-700 text-white hover:bg-teal-800 border-teal-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }
              >
                {option.label}
              </Button>
            );
          })}
        </div>

        {/* Limpiar filtros */}
        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={resetFilters}
            className="text-slate-500 hover:text-slate-800"
          >
            <RotateCcw className="size-3" />
            Limpiar filtros
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3">
        {/* Rango de años */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-600">
            Rango de años:
          </span>
          <Select
            value={yearPreset}
            onValueChange={handlePresetChange}
            disabled={disabled}
          >
            <SelectTrigger className="w-[175px] bg-white text-xs">
              <SelectValue>{YEAR_PRESET_LABELS[yearPreset]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Cualquier año</SelectItem>
              <SelectItem value="5y">Últimos 5 años</SelectItem>
              <SelectItem value="10y">Últimos 10 años</SelectItem>
              <SelectItem value="custom">Rango personalizado</SelectItem>
            </SelectContent>
          </Select>

          {yearPreset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                aria-label="Año desde"
                placeholder="Desde"
                min={1950}
                max={2100}
                disabled={disabled}
                value={customFromDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomFromDraft(val);
                  if (val === '' || /^\d{4}$/.test(val)) {
                    commitCustomYears(val, customToDraft);
                  }
                }}
                onBlur={() => commitCustomYears(customFromDraft, customToDraft)}
                className="h-8 w-20 text-xs"
              />
              <span className="text-xs text-slate-400">—</span>
              <Input
                type="number"
                aria-label="Año hasta"
                placeholder="Hasta"
                min={1950}
                max={2100}
                disabled={disabled}
                value={customToDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomToDraft(val);
                  if (val === '' || /^\d{4}$/.test(val)) {
                    commitCustomYears(customFromDraft, val);
                  }
                }}
                onBlur={() => commitCustomYears(customFromDraft, customToDraft)}
                className="h-8 w-20 text-xs"
              />
            </div>
          )}
        </div>

        {/* Solo acceso abierto */}
        <label className="ml-auto flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100/80">
          <LockOpen className="size-3.5 text-emerald-700" />
          <span>Solo acceso abierto</span>
          <Switch
            checked={filters.openAccessOnly}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChange({ ...filters, openAccessOnly: Boolean(checked) })
            }
          />
        </label>
      </div>
    </div>
  );
}
