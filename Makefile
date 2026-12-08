BIN := slackmoji

.PHONY: install test check
install:
	./install.sh

test:
	npm test

check:
	npm run check
