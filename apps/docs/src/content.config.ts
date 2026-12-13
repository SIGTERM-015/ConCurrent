import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

export const collections = {
	docs: defineCollection({
		loader: docsLoader(),
		schema: docsSchema({
			// How much of what a page describes exists today. Absent means all of it. PageTitle shows the badge.
			extend: z.object({ status: z.enum(['planned', 'partial']).optional() }),
		}),
	}),
};
