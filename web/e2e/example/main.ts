import { mount } from 'svelte';
import '../../src/app.css';
import Example from './Example.svelte';

mount(Example, { target: document.getElementById('app')! });
