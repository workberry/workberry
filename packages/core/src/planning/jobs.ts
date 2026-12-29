/**
 * What people in a team do, in the order they are listed. This is their job, not their access:
 * who may edit Workberry is the separate team role.
 */
export const JOBS = [
  { id: 'developer', label: 'Developer', one: 'developer', many: 'developers' },
  { id: 'data_engineer', label: 'Data Engineer', one: 'data engineer', many: 'data engineers' },
  { id: 'qa', label: 'QA', one: 'QA', many: 'QA' },
  { id: 'devops', label: 'DevOps', one: 'DevOps', many: 'DevOps' },
  { id: 'designer', label: 'Designer', one: 'designer', many: 'designers' },
  { id: 'business_analyst', label: 'Business Analyst', one: 'business analyst', many: 'business analysts' },
  { id: 'scrum_master', label: 'Scrum Master', one: 'scrum master', many: 'scrum masters' },
  { id: 'product_owner', label: 'Product Owner', one: 'product owner', many: 'product owners' },
  { id: 'lead', label: 'Lead', one: 'lead', many: 'leads' },
] as const;

export type Job = (typeof JOBS)[number]['id'];

const jobOf = (id: Job) => JOBS.find((job) => job.id === id)!;

export const jobLabel = (id: Job): string => jobOf(id).label;

/** For use inside a sentence: `data engineer`, `QA`. */
export const jobNoun = (id: Job, count = 1): string => (count === 1 ? jobOf(id).one : jobOf(id).many);

/** Place in the list, for sorting people: developers first, the lead last. */
export const jobRank = (id: Job): number => JOBS.findIndex((job) => job.id === id);
