# Big brains: 40 classics, letters vs word pieces

How the two 10M-size models on the lesson pages were made. Run everything from the `llm/` folder.

1. **Download the books** (public domain, from Project Gutenberg) into `data/books/`, one `<id>.txt` per book:

   ```bash
   mkdir -p data/books
   for id in 11 16 35 36 43 55 74 76 84 98 100 120 135 145 158 161 174 205 345 514 730 766 768 996 1023 1184 1260 1342 1399 1400 1661 1727 1952 2554 2591 2600 2701 4300 6130 28054 ; do
     curl -sL "https://www.gutenberg.org/cache/epub/$id/pg$id.txt" -o data/books/$id.txt
   done
   ```

   Shakespeare is `100`. Together they are about 45 million letters.

2. **Clean and join them**: `python tokens/build_library.py` strips the Gutenberg headers, straightens quotes and writes `data/library.txt`.

3. **Letter brain** (10M weights, about 3 hours on 4 CPU cores):

   ```bash
   python train.py --data data/library.txt --size cpu-10m --steps 8000 --eval-every 500 --log-every 50 --lr 6e-4 --out out-big
   ```

4. **Word-piece brain** (12.5M weights, 4,096 word pieces):

   ```bash
   pip install tokenizers
   python tokens/make_tok.py          # learns the 4,096 pieces, writes data/tokenizer.json, data/bpe.json, data/ids.npy
   python tokens/train_tokens.py --steps 6000
   ```

5. **Export for the web pages**: `python web-tools/export_q8.py <model.pt> weights.json <steps> <val loss> [data/bpe.json]`. It stores the big matrices as 8-bit numbers with one scale per row, which halves the file size with almost no change in output.

## Comparing letters and word pieces fairly

A word piece covers about 3.45 letters, so the raw losses aren't comparable. Convert both to **bits per letter**: `loss / letters_per_piece / ln 2`. Lower is better.

Both models hold out every 10th 2,000-letter chunk as unseen test text, so every book is in the test set (not just the last one).
