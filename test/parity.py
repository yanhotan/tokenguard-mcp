"""Optional independent reference check. Run after both vocabularies are installed."""
import json
import subprocess
import tiktoken

cases = [
    " hello", "お誕生日おめでとう", "🚀💡", "你好", " café\u0301", "it's I'LL",
    "   \r\n  ", "1234567890", "A_B=3", "a"*511, "     end",
    "ERROR #32987", "👩‍💻", "العربية", "中文 test 3", "...\n\n", "𐀀", "ßÇ5", "مرحبا", "hi!!"
]
texts = [x + str(i) + "\t" + cases[(j+i+1)%len(cases)] for j,x in enumerate(cases) for i in range(10)]
for profile in ("cl100k_base", "o200k_base"):
    enc = tiktoken.get_encoding(profile)
    expected = [len(enc.encode_ordinary(x)) for x in texts]
    result = subprocess.run(["node","test/compare.js",profile], input=json.dumps(texts),
                            capture_output=True, text=True, check=True)
    actual = json.loads(result.stdout)
    for x, a, e in zip(texts, actual, expected, strict=True):
        assert a == e, (profile, x, a, e)
    print(profile, len(actual), "matched")
