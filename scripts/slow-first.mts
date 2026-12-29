// The order of the test files for Vitest. By itself it starts with the largest files and shards them by a hash of their
// name. Ours are slow because they wait, not because they are long, so one started last, or two in one shard, made
// everybody else wait.
type File = { moduleId: string };
type Vitest = { config: { shard?: { index: number; count: number } } };

/** Half of the processors on a computer that does other things too, where all of them make what measures time fail. CI keeps what Vitest does. */
export const maxWorkers = process.env.CI ? undefined : '50%';

/** `slow` has the slowest files, the slowest first. The rest go after them. Any file may be missing here: it only takes longer. */
export const slowFirst = (slow: string[]) =>
	class {
		#shard;
		constructor({ config }: Vitest) {
			this.#shard = config.shard;
		}
		async sort<T extends File>(files: T[]) {
			const rank = ({ moduleId }: File) => (slow.findIndex((name) => moduleId.includes(`/${name}.test.`)) + slow.length + 1) % (slow.length + 1);
			return [...files].sort((a, b) => rank(a) - rank(b) || (a.moduleId < b.moduleId ? -1 : 1));
		}
		/** Dealt back and forth, so that the shard with the slowest file does not get the slowest of the next ones too. */
		async shard<T extends File>(files: T[]) {
			const { index, count } = this.#shard ?? { index: 1, count: 1 };
			return (await this.sort(files)).filter((_, i) => {
				const at = i % (2 * count);
				return (at < count ? at : 2 * count - 1 - at) === index - 1;
			});
		}
	};
