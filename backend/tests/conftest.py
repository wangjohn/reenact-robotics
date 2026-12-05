import os
import tempfile

# Each test run gets its own empty database and data folder.
os.environ["REENACT_DATA_DIR"] = tempfile.mkdtemp(prefix="reenact-test-")
os.environ.pop("DATABASE_URL", None)
os.environ["AUTH_DISABLED"] = "1"  # one test turns the sign-in check back on
