import os
import tempfile

# Each test run gets its own empty database and data folder.
os.environ["REENACT_DATA_DIR"] = tempfile.mkdtemp(prefix="reenact-test-")
os.environ.pop("DATABASE_URL", None)
os.environ.pop("AUTH_JWKS_URL", None)
