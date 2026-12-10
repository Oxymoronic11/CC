import json, numpy as np
from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders
tok = Tokenizer(models.BPE())
tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
tok.decoder = decoders.ByteLevel()
tr = trainers.BpeTrainer(vocab_size=4096, initial_alphabet=pre_tokenizers.ByteLevel.alphabet(), show_progress=False)
tok.train(["data/library.txt"], tr)
tok.save("data/tokenizer.json")
text = open("data/library.txt").read()
ids = []
B = 2_000_000
for i in range(0, len(text), B):
    ids += tok.encode(text[i:i + B]).ids
ids = np.array(ids, dtype=np.int16)
np.save("data/ids.npy", ids)
print("tokens", len(ids), "chars/token", round(len(text) / len(ids), 2))
print(tok.encode("It was a dark and stormy night. ROMEO:\nWhat light").tokens)
