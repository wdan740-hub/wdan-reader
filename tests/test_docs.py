"""产品与技术文档的本地链接及验收覆盖检查，无第三方依赖。"""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


class DocumentationTests(unittest.TestCase):
    def test_local_markdown_links_resolve(self):
        documents = [ROOT / "README.md", ROOT / "AGENTS.md"]
        documents.extend((ROOT / "docs").glob("*.md"))
        self.assertTrue(documents)
        for document in documents:
            for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", document.read_text()):
                if "://" in target or target.startswith("#"):
                    continue
                with self.subTest(document=document.name, target=target):
                    self.assertTrue((document.parent / target.split("#")[0]).is_file())

    def test_product_acceptance_ids_are_unique_and_preserved(self):
        product = (ROOT / "docs/product-design.md").read_text()
        ids = re.findall(r"^\| (T\d{2}) \|", product, re.MULTILINE)
        self.assertEqual(ids, [f"T{i:02d}" for i in range(1, 11)])


if __name__ == "__main__":
    unittest.main()
