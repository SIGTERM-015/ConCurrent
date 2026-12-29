import readme from '../../../../docs/README.md?raw';
import { indexOf } from '../../site.mjs';

type Page = { id: string; title: string; description: string };
type Group = { label: string; pages: [Page, ...Page[]] };
type Index = { home: { title: string; tagline: string }; sections: { label: string; folder: string; groups: [Group, ...Group[]] }[]; pages: Map<string, Page> };

/** Which pages there are, in their order. */
export const index = indexOf(readme) as Index;
