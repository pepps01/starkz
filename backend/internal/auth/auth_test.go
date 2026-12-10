package auth

import (
	"encoding/base32"
	"testing"
	"time"
)

func TestPasswordHashRoundTrip(t *testing.T) {
	h, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if ok, _ := VerifyPassword("correct horse battery", h); !ok {
		t.Fatal("valid password rejected")
	}
	if ok, _ := VerifyPassword("wrong password!!", h); ok {
		t.Fatal("invalid password accepted")
	}
	h2, _ := HashPassword("correct horse battery")
	if h == h2 {
		t.Fatal("hashes must be salted")
	}
}

// RFC 6238 Appendix B test vectors (SHA-1, 8 digits truncated to 6 here).
func TestTOTPMatchesRFC6238(t *testing.T) {
	secret := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("12345678901234567890"))
	vectors := map[int64]string{59: "287082", 1111111109: "081804", 1234567890: "005924", 2000000000: "279037"}
	for ts, want := range vectors {
		got, err := totpCode(secret, uint64(ts/30))
		if err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Errorf("t=%d: got %s want %s", ts, got, want)
		}
		if !VerifyTOTP(secret, want, time.Unix(ts, 0)) {
			t.Errorf("t=%d: VerifyTOTP rejected valid code", ts)
		}
	}
	if VerifyTOTP(secret, "000000", time.Unix(59, 0)) {
		t.Error("accepted wrong code")
	}
}

func TestSecretEncryption(t *testing.T) {
	var key [32]byte
	copy(key[:], "0123456789abcdef0123456789abcdef")
	sealed, err := encrypt(key, []byte("JBSWY3DPEHPK3PXP"))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := decrypt(key, sealed)
	if err != nil || string(plain) != "JBSWY3DPEHPK3PXP" {
		t.Fatalf("round trip failed: %q %v", plain, err)
	}
	key[0] ^= 1
	if _, err := decrypt(key, sealed); err == nil {
		t.Fatal("decryption with wrong key must fail")
	}
}
