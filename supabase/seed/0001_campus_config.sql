-- ============================================================================
-- PU Padosi - Campus Config Seed Data (Confirmed Poornima University Data)
-- ============================================================================

-- 1. Living Zones
insert into public.zones (name, slug, sort_order, is_active) values
  ('Boys Hostel H-1', 'boys-hostel-h1', 1, true),
  ('Boys Hostel H-2', 'boys-hostel-h2', 2, true),
  ('Boys Hostel H-3', 'boys-hostel-h3', 3, true),
  ('Boys Hostel H-4', 'boys-hostel-h4', 4, true),
  ('Girls Hostel G-1', 'girls-hostel-g1', 5, true),
  ('Girls Hostel G-2', 'girls-hostel-g2', 6, true),
  ('Day Scholar', 'day-scholar', 7, true)
on conflict (slug) do update
  set name = excluded.name,
      sort_order = excluded.sort_order,
      is_active = excluded.is_active;

-- 2. Faculties & Programs (Departments)
insert into public.departments (faculty, program, label, sort_order, is_active) values
  ('Faculty of Computer Science & Engineering', 'B.Tech', 'Faculty of Computer Science & Engineering — B.Tech', 1, true),
  ('Faculty of Computer Science & Engineering', 'BCA', 'Faculty of Computer Science & Engineering — BCA', 2, true),
  ('Faculty of Computer Science & Engineering', 'MCA', 'Faculty of Computer Science & Engineering — MCA', 3, true),
  ('Faculty of Computer Science & Engineering', 'Ph.D.', 'Faculty of Computer Science & Engineering — Ph.D.', 4, true),

  ('Faculty of Engineering & Technology', 'B.Tech', 'Faculty of Engineering & Technology — B.Tech', 5, true),
  ('Faculty of Engineering & Technology', 'M.Tech', 'Faculty of Engineering & Technology — M.Tech', 6, true),
  ('Faculty of Engineering & Technology', 'Ph.D.', 'Faculty of Engineering & Technology — Ph.D.', 7, true),

  ('Faculty of Planning & Architecture', 'B.Arch.', 'Faculty of Planning & Architecture — B.Arch.', 8, true),
  ('Faculty of Planning & Architecture', 'M.Plan.', 'Faculty of Planning & Architecture — M.Plan.', 9, true),
  ('Faculty of Planning & Architecture', 'Ph.D.', 'Faculty of Planning & Architecture — Ph.D.', 10, true),

  ('Faculty of Design & Arts', 'B.Sc', 'Faculty of Design & Arts — B.Sc', 11, true),
  ('Faculty of Design & Arts', 'BA Performing Arts – Dance/Theatre/Music', 'Faculty of Design & Arts — BA Performing Arts – Dance/Theatre/Music', 12, true),
  ('Faculty of Design & Arts', 'B.Des (FTD)', 'Faculty of Design & Arts — B.Des (FTD)', 13, true),
  ('Faculty of Design & Arts', 'B.Des (ID)', 'Faculty of Design & Arts — B.Des (ID)', 14, true),
  ('Faculty of Design & Arts', 'BVA', 'Faculty of Design & Arts — BVA', 15, true),
  ('Faculty of Design & Arts', 'M.Des (ID & PD)', 'Faculty of Design & Arts — M.Des (ID & PD)', 16, true),
  ('Faculty of Design & Arts', 'MVA', 'Faculty of Design & Arts — MVA', 17, true),
  ('Faculty of Design & Arts', 'BA JMC', 'Faculty of Design & Arts — BA JMC', 18, true),
  ('Faculty of Design & Arts', 'MA JMC', 'Faculty of Design & Arts — MA JMC', 19, true),
  ('Faculty of Design & Arts', 'Ph.D.', 'Faculty of Design & Arts — Ph.D.', 20, true),

  ('Faculty of Management & Commerce', 'B.Com', 'Faculty of Management & Commerce — B.Com', 21, true),
  ('Faculty of Management & Commerce', 'BBA', 'Faculty of Management & Commerce — BBA', 22, true),
  ('Faculty of Management & Commerce', 'MBA', 'Faculty of Management & Commerce — MBA', 23, true),
  ('Faculty of Management & Commerce', 'Ph.D.', 'Faculty of Management & Commerce — Ph.D.', 24, true),

  ('Poornima Institute of Hotel Management', 'PIHM', 'Poornima Institute of Hotel Management — PIHM', 25, true),

  ('Faculty of Science & Humanities', 'B.Sc', 'Faculty of Science & Humanities — B.Sc', 26, true),
  ('Faculty of Science & Humanities', 'BA', 'Faculty of Science & Humanities — BA', 27, true),
  ('Faculty of Science & Humanities', 'Ph.D.', 'Faculty of Science & Humanities — Ph.D.', 28, true),

  ('Faculty of Public Health', 'MPH', 'Faculty of Public Health — MPH', 29, true),
  ('Faculty of Public Health', 'Ph.D.', 'Faculty of Public Health — Ph.D.', 30, true),

  ('Faculty of Innovation, Research & Entrepreneurship', 'B.Com', 'Faculty of Innovation, Research & Entrepreneurship — B.Com', 31, true),
  ('Faculty of Innovation, Research & Entrepreneurship', 'BBA', 'Faculty of Innovation, Research & Entrepreneurship — BBA', 32, true),
  ('Faculty of Innovation, Research & Entrepreneurship', 'MBA', 'Faculty of Innovation, Research & Entrepreneurship — MBA', 33, true)
on conflict (label) do update
  set faculty = excluded.faculty,
      program = excluded.program,
      sort_order = excluded.sort_order,
      is_active = excluded.is_active;

-- 3. Public Meetup Points
insert into public.meetup_points (name, description, sort_order, is_active) values
  ('Main Gate Hub', 'Primary security-monitored campus entrance hub', 1, true),
  ('Central Library', 'Main library entrance desk area', 2, true),
  ('Academic Block Reception', 'Ground floor academic reception counter', 3, true),
  ('Hostel Reception', 'Respective hostel warden/reception desk', 4, true),
  ('Food Court/Canteen', 'Central campus food court common seating', 5, true)
on conflict (name) do update
  set description = excluded.description,
      sort_order = excluded.sort_order,
      is_active = excluded.is_active;
