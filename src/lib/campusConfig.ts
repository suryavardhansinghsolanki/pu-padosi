import { supabase } from './supabase';
import type { Department, MeetupPoint, Zone } from '../types/database';

export interface CampusConfigData {
  zones: Zone[];
  departments: Department[];
  meetupPoints: MeetupPoint[];
}

export async function fetchCampusConfig(): Promise<CampusConfigData> {
  if (!supabase) {
    return { zones: [], departments: [], meetupPoints: [] };
  }

  const [zonesRes, departmentsRes, meetupRes] = await Promise.all([
    supabase.from('zones').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('departments').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('meetup_points').select('*').eq('is_active', true).order('sort_order'),
  ]);

  if (zonesRes.error) throw new Error(zonesRes.error.message);
  if (departmentsRes.error) throw new Error(departmentsRes.error.message);
  if (meetupRes.error) throw new Error(meetupRes.error.message);

  return {
    zones: (zonesRes.data ?? []) as Zone[],
    departments: (departmentsRes.data ?? []) as Department[],
    meetupPoints: (meetupRes.data ?? []) as MeetupPoint[],
  };
}

export function groupDepartmentsByFaculty(
  departments: Department[],
): Array<{ faculty: string; items: Department[] }> {
  const map = new Map<string, Department[]>();
  for (const dept of departments) {
    const existing = map.get(dept.faculty) ?? [];
    existing.push(dept);
    map.set(dept.faculty, existing);
  }
  return Array.from(map.entries()).map(([faculty, items]) => ({ faculty, items }));
}
