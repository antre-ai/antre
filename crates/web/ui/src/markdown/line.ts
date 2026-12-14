// ── One source line, consumed column by column ──────────────
//
// Container prefixes (`>`, list indentation) are measured in columns with
// tabs stopping every 4, as CommonMark does. A tab can be consumed in part:
// the columns left of it come back as spaces in `rest()`, so code inside a
// list item keeps its indentation.

const TAB_STOP = 4;

export class LineCursor {
	readonly text: string;
	pos = 0;
	col = 0;
	/** Columns left of the tab at `pos` after part of it was consumed. */
	private tabRest = 0;

	constructor(text: string) {
		this.text = text;
	}

	/** Columns of whitespace from the cursor. */
	indent(): number {
		let cols = this.tabRest;
		let col = this.col + this.tabRest;
		for (let index = this.tabRest ? this.pos + 1 : this.pos; index < this.text.length; index++) {
			const ch = this.text[index];
			if (ch === " ") {
				cols++;
				col++;
			} else if (ch === "\t") {
				const width = TAB_STOP - (col % TAB_STOP);
				cols += width;
				col += width;
			} else break;
		}
		return cols;
	}

	/** Consume up to `columns` columns of whitespace. */
	consume(columns: number): void {
		let left = columns;
		while (left > 0) {
			if (this.tabRest > 0) {
				const take = Math.min(left, this.tabRest);
				this.tabRest -= take;
				this.col += take;
				left -= take;
				if (this.tabRest === 0) this.pos++;
				continue;
			}
			const ch = this.text[this.pos];
			if (ch === " ") {
				this.pos++;
				this.col++;
				left--;
			} else if (ch === "\t") {
				const width = TAB_STOP - (this.col % TAB_STOP);
				if (width <= left) {
					this.pos++;
					this.col += width;
					left -= width;
				} else {
					this.tabRest = width - left;
					this.col += left;
					left = 0;
				}
			} else break;
		}
	}

	skipSpaces(): void {
		this.consume(this.indent());
	}

	/** Consume `count` non-whitespace characters. */
	advance(count: number): void {
		this.pos += count;
		this.col += count;
	}

	/** Index of the first non-whitespace character from the cursor. */
	firstNonSpace(): number {
		let index = this.tabRest ? this.pos + 1 : this.pos;
		while (index < this.text.length && (this.text[index] === " " || this.text[index] === "\t")) index++;
		return index;
	}

	/** Text after the whitespace at the cursor. */
	trimmed(): string {
		return this.text.slice(this.firstNonSpace());
	}

	rest(): string {
		return this.tabRest ? " ".repeat(this.tabRest) + this.text.slice(this.pos + 1) : this.text.slice(this.pos);
	}

	isBlank(): boolean {
		return this.firstNonSpace() >= this.text.length;
	}
}
