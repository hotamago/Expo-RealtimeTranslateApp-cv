import { useColorScheme as _useColorScheme } from 'react-native';
import { useEffect, useState } from 'react';
import { Appearance } from 'react-native';

// The useColorScheme value is always either light or dark, but the built-in
// type suggests that it can be null. This will not happen in practice, so this
// makes it a bit easier to work with.
export function useColorScheme(): 'light' | 'dark' {
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>(_useColorScheme() || 'light');
  
  useEffect(() => {
    const subscription = Appearance.addChangeListener(({ colorScheme: newColorScheme }) => {
      setColorScheme(newColorScheme as 'light' | 'dark' || 'light');
    });
    
    return () => {
      subscription.remove();
    };
  }, []);
  
  return colorScheme;
}