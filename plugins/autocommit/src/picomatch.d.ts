// The part of picomatch's API scope-resolver.ts uses (picomatch ships no types of its own).

declare module "picomatch" {
	interface PicomatchOptions {
		dot?: boolean;
		nocase?: boolean;
	}
	type Matcher = (input: string) => boolean;
	function picomatch(glob: string | readonly string[], options?: PicomatchOptions): Matcher;
	namespace picomatch {
		function isMatch(input: string, glob: string | readonly string[], options?: PicomatchOptions): boolean;
	}
	export default picomatch;
}
